package com.dcai.semanticservice.simulation

import com.dcai.semanticservice.graph.FusekiGraphStoreConfig
import com.dcai.semanticservice.graph.FusekiCredentials
import com.dcai.semanticservice.graph.FusekiNamedGraphWriter
import com.dcai.semanticservice.graph.FusekiReadOnlyConfig
import com.dcai.semanticservice.ingestion.FileSourceExtractLoader
import com.dcai.semanticservice.replay.RecoveryReviewReplay
import com.dcai.semanticservice.replay.evaluateRecoveryReview
import java.net.URI
import java.nio.channels.FileChannel
import java.nio.file.Files
import java.nio.file.Path
import java.nio.file.StandardCopyOption
import java.nio.file.StandardOpenOption
import java.security.MessageDigest
import java.util.HexFormat
import java.util.UUID

class UpsIngestionSimulation private constructor(
    private val scenario: UpsIngestionScenario,
    val automatic: Boolean,
    private val graph: UpsSimulationGraph,
    private val checkpoint: Path,
    private val lockChannel: FileChannel,
    private val fixtureDigest: String,
    internal val shared: SharedUpsRevisions?,
) : AutoCloseable {
    private val run = UUID.randomUUID().toString()
    private var index = 0
    private var snapshot = emptyMap<String, Any?>()
    var available = false
        private set
    var revision: String? = null
        private set

    internal fun initialize() {
        if (shared != null) {
            shared.verifyDataset()
            shared.cleanUnpublished()
            val current = shared.resolve()
            if (current == null) publish(0) else {
                requireCheckpoint(current)
                index = current.step
                revision = current.id
                available = true
                check(shared.ready() == "ready") { "Published UPS graphs are incomplete" }
                shared.heartbeat(current.id)
            }
            return
        }
        val existing = Files.exists(checkpoint)
        if (existing) {
            val parts = Files.readString(checkpoint).trim().split(' ')
            require(parts.size == 3 && parts[0] == scenario.scenario.name && parts[1] == fixtureDigest) {
                "UPS checkpoint belongs to a different scenario or fixture version"
            }
            index = parts[2].toInt()
            require(index in scenario.steps.indices)
        }
        graph.verifyDataset(existing)
        if (!existing) saveCursor(index)
        publish(index)
    }

    internal fun advance(): Boolean {
        if (index == scenario.steps.lastIndex) return false
        publish(index + 1)
        return true
    }

    internal fun tick(startSecond: Long, elapsed: Long) {
        val next = scenario.steps.indexOfLast { it <= startSecond + elapsed }
        if (!available || next > index) {
            // Apply every scheduled arrival, even if a previous write ran long.
            advance()
        }
    }

    internal fun currentSecond() = scenario.steps[index]

    internal fun maintain() {
        if (shared == null) return
        revision?.let(shared::heartbeat)
        shared.cleanRetired()
    }

    internal fun payload(): Map<String, Any?> = snapshot

    private fun saveCursor(step: Int) {
        val temp = Files.createTempFile(checkpoint.parent, "checkpoint-", ".tmp")
        try {
            Files.writeString(temp, "${scenario.scenario.name} $fixtureDigest $step\n", StandardOpenOption.SYNC)
            Files.move(temp, checkpoint, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE)
        } finally {
            Files.deleteIfExists(temp)
        }
    }

    private fun publish(step: Int) {
        val second = scenario.steps[step]
        val deliveries = scenario.delivered(second)
        val decision = evaluateRecoveryReview(deliveries.map { it.event })
        // Each candidate has independent graph names, including retries of the same step.
        val nextRevision = if (shared == null) "$run:$step" else "ups-${UUID.randomUUID()}-$step"
        val stale = scenario.validationStale(second)

        val policy = RecoveryReviewReplay.policy
        val nextSnapshot = mapOf(
            "incidentId" to "INC-001", "revision" to nextRevision, "scenario" to scenario.scenario.name,
            "asOf" to scenario.clock(second).toString(), "elapsedSeconds" to second,
            "completed" to (step == scenario.steps.lastIndex),
            "status" to if (stale) "UNKNOWN" else decision.status.name,
            "approvalId" to decision.approvalId?.takeUnless { stale },
            "validationSource" to mapOf(
                "status" to when {
                    stale -> "STALE"
                    !scenario.validationConnected(second) -> "DISCONNECTED"
                    else -> "CURRENT"
                },
                "lastSuccessAt" to scenario.clock(scenario.lastSuccess(second)).toString(),
            ),
            "gates" to decision.gates.map { gate ->
                if (stale && gate.key == "validation") gate.payload() + ("state" to "MISSING") else gate.payload()
            },
            "policyId" to policy.id,
            "evidence" to (deliveries.map { delivery ->
                delivery.event.evidence.payload() + mapOf(
                    "sourceSystem" to delivery.source, "sourceRecordId" to "SRC-${delivery.recordId}",
                    "recordVersion" to delivery.version, "deliverAt" to scenario.clock(delivery.second).toString(),
                    "receivedAt" to scenario.clock(scenario.receivedSecond(delivery)).toString(),
                )
            } + policy.payload()),
        )
        val publishedRevision = if (shared == null) {
            available = false
            graph.publish(deliveries, scenario.clock(second), decision, stale)
            saveCursor(step)
            nextRevision
        } else {
            val current = shared.resolve()
            current?.let(::requireCheckpoint)
            if (current != null && current.step == step) current.id else {
                check((current?.step ?: -1) == step - 1) { "UPS checkpoint is not at the previous step" }
                shared.cleanUnpublished()
                graph.publish(deliveries, scenario.clock(second), decision, stale, nextRevision)
                shared.publish(current, nextRevision, checkpointKey(), step, nextSnapshot)
                nextRevision
            }
        }
        snapshot = nextSnapshot
        index = step
        revision = publishedRevision
        available = true
        println("ups_simulation_published revision=$revision elapsedSeconds=$second validationStale=$stale")
    }

    private fun checkpointKey() = "${scenario.scenario.name} $fixtureDigest"

    private fun requireCheckpoint(current: SharedUpsRevisions.Revision) {
        require(current.checkpoint == checkpointKey() && current.step in scenario.steps.indices) {
            "UPS checkpoint belongs to a different scenario or fixture version"
        }
    }

    override fun close() = lockChannel.close()

    companion object {
        fun fromEnvironment(repoRoot: Path, env: Map<String, String> = System.getenv()): Pair<UpsIngestionSimulation, FusekiReadOnlyConfig>? {
            val role = env["DCAI_UPS_SIMULATION_ROLE"] ?: "local"
            require(role in setOf("local", "writer", "reader")) { "UPS simulation role must be local, writer, or reader" }
            if (role == "reader") return null
            val choice = env["DCAI_UPS_SIMULATION"]
            if (choice == null) {
                require(role == "local") { "Shared UPS writer requires a scenario" }
                return null
            }
            val scenario = when (choice) {
                "normal" -> UpsScenario.NORMAL
                "validation-outage" -> UpsScenario.VALIDATION_OUTAGE
                else -> error("DCAI_UPS_SIMULATION must be normal or validation-outage")
            }
            val mode = when (env["DCAI_UPS_SIMULATION_MODE"] ?: "manual") {
                "manual" -> IngestionMode.MANUAL
                "automatic" -> IngestionMode.AUTOMATIC
                else -> error("DCAI_UPS_SIMULATION_MODE must be manual or automatic")
            }
            val fuseki = datasetConfig(env)
            val state = Path.of(requireNotNull(env["DCAI_UPS_SIMULATION_STATE_DIR"])).toAbsolutePath()
            Files.createDirectories(state)
            val fixture = repoRoot.resolve("fixtures/source-extracts/local-controlled-source-v1.properties")
            val schedule = repoRoot.resolve("fixtures/ups-ingestion/deliveries.tsv")
            val backgroundCases = (env["DCAI_UPS_SIMULATION_BACKGROUND_CASES"] ?: "0").toInt()
            require(backgroundCases in 0..50 && (backgroundCases == 0 || role == "writer")) {
                "Background cases are available only in shared UPS simulation (0–50)"
            }
            val digest = MessageDigest.getInstance("SHA-256").apply {
                update(Files.readAllBytes(fixture))
                update(Files.readAllBytes(schedule))
                update("ups-ingestion-v1".toByteArray())
                if (backgroundCases > 0) update("background-v1:$backgroundCases".toByteArray())
            }
            val graph = UpsSimulationGraph(repoRoot, FileSourceExtractLoader().load(fixture),
                FusekiNamedGraphWriter(FusekiGraphStoreConfig(fuseki.datasetUrl, credentials = fuseki.credentials)), fuseki, backgroundCases)
            val lock = FileChannel.open(state.resolve("writer.lock"), StandardOpenOption.CREATE, StandardOpenOption.WRITE)
            try {
                checkNotNull(lock.tryLock()) { "UPS simulation already owns this state directory" }
                return UpsIngestionSimulation(UpsIngestionScenario(schedule, scenario), mode == IngestionMode.AUTOMATIC,
                    graph, state.resolve("cursor"), lock, HexFormat.of().formatHex(digest.digest()),
                    if (role == "writer") SharedUpsRevisions(fuseki) else null) to fuseki
            } catch (failure: Throwable) {
                lock.close()
                throw failure
            }
        }

        internal fun datasetConfig(env: Map<String, String>): FusekiReadOnlyConfig {
            val dataset = requireNotNull(env["DCAI_UPS_SIMULATION_DATASET_URL"]).trimEnd('/')
            val uri = URI.create(dataset)
            require(uri.scheme == "http" && uri.host in setOf("localhost", "127.0.0.1", "host.docker.internal", "ups-fuseki") &&
                uri.path == "/ups-ingest-simulation" && uri.query == null && uri.fragment == null && uri.userInfo == null) {
                "UPS simulation requires a dedicated local /ups-ingest-simulation Fuseki dataset"
            }
            val user = env["DCAI_UPS_FUSEKI_USER"]
            val password = env["DCAI_UPS_FUSEKI_PASSWORD"]
            require((user == null) == (password == null)) { "UPS Fuseki credentials require both a user and a password" }
            return FusekiReadOnlyConfig(dataset, credentials = user?.let { FusekiCredentials(it, checkNotNull(password)) })
        }
    }
}
