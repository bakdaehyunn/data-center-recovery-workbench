package com.dcai.semanticservice.simulation

import com.dcai.semanticservice.graph.FusekiGraphStoreConfig
import com.dcai.semanticservice.graph.FusekiCredentials
import com.dcai.semanticservice.graph.FusekiNamedGraphWriter
import com.dcai.semanticservice.graph.FusekiReadOnlyConfig
import com.dcai.semanticservice.ingestion.FileSourceExtractLoader
import com.dcai.semanticservice.replay.RecoveryEvent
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
    private val externalToken: String?,
    private val queueTransport: UpsAlarmTransport? = null,
    private val pendingReceipts: UpsPendingReceipts? = null,
) : AutoCloseable {
    private val journal = externalToken?.let { UpsAlarmJournal(checkNotNull(shared)) }
    internal val acceptsAlarms = journal != null
    internal val directAlarmIngress = acceptsAlarms && queueTransport == null
    private val queueProcessor = queueTransport?.let {
        UpsQueueProcessor(it, checkNotNull(pendingReceipts), write = { item ->
            checkNotNull(journal).let { if (item.heartbeat) it.heartbeat(item.body, item.timestamp()) else it.accept(item.body, item.timestamp()) }
        }, publish = { publishPendingAlarm() })
    }
    internal val consumesQueue = queueProcessor != null
    internal fun processQueuedAlarm() { queueProcessor?.tick() }

    internal fun authorizedAlarmSender(header: String?): Boolean =
        externalToken != null && header != null && MessageDigest.isEqual(
            "Bearer $externalToken".toByteArray(), header.toByteArray(),
        )

    internal fun receiveAlarm(body: String, heartbeat: Boolean): UpsAlarmResult =
        checkNotNull(journal).let { if (heartbeat) it.heartbeat(body) else it.accept(body) }

    internal fun publishPendingAlarm(): Boolean {
        val alarms = journal?.alarms() ?: return false
        val current = checkNotNull(shared).resolve()
        if (current?.publishedAlarmVersions() == alarms.map(UpsAlarm::version)) return false
        publish(index, alarms)
        return true
    }

    private fun SharedUpsRevisions.Revision.publishedAlarmVersions() =
        (payload["externalAlarmVersions"] as? List<*>)?.map { (it as Number).toInt() }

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

    private fun withExternalAlarm(delivery: UpsDelivery): UpsDelivery? = when (delivery.recordId) {
        "EVIDENCE-001" -> null
        "EVIDENCE-001-CLEAR" -> {
            val event = delivery.event as RecoveryEvent.OperationsCheck
            delivery.copy(event = event.copy(evidence = event.evidence.copy(
                id = "EVIDENCE-001-STABLE",
                title = "수리 후 전원 안정성 확인",
                original = "수리 후 관찰 기간에 영향받은 랙 4곳의 A/B 전원이 모두 유지됐습니다.",
            )))
        }
        "APPROVAL-001" -> {
            val event = delivery.event as RecoveryEvent.Approval
            delivery.copy(event = event.copy(
                evidence = event.evidence.copy(original =
                    "VAL-001-RERUN, WO-001-SIGNOFF, EVIDENCE-001-STABLE, UPS-ALARM-001-CLEARED를 근거로 INC-001의 정상 운영 복귀를 승인했습니다."),
                operationsCheckId = "EVIDENCE-001-STABLE", alarmId = UPS_ALARM_CLEARED,
            ))
        }
        else -> delivery
    }

    private fun publish(step: Int, alarms: List<UpsAlarm>? = journal?.alarms()) {
        val second = scenario.steps[step]
        val scheduled = scenario.delivered(second)
        val deliveries = if (alarms == null) scheduled else scheduled.mapNotNull(::withExternalAlarm) +
            alarms.map { UpsDelivery(second, UPS_ALARM_SOURCE, it.version, it.event(), it) }
        val decision = evaluateRecoveryReview(deliveries.map { it.event }, externalAlarmRequired = alarms != null)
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
                val timing = delivery.alarm?.let { alarm ->
                    mapOf("sourceRecordId" to UPS_ALARM_RECORD, "assetId" to UPS_ALARM_ASSET,
                        "alarmState" to if (alarm.version == 1) "ACTIVE" else "CLEARED",
                        "receivedAt" to alarm.receivedAt.toString())
                } ?: mapOf("sourceRecordId" to "SRC-${delivery.recordId}",
                    "deliverAt" to scenario.clock(delivery.second).toString(),
                    "receivedAt" to scenario.clock(scenario.receivedSecond(delivery)).toString())
                delivery.event.evidence.payload() + timing + mapOf(
                    "sourceSystem" to delivery.source, "recordVersion" to delivery.version,
                )
            } + policy.payload()),
        ) + if (alarms == null) emptyMap() else mapOf(
            "externalAlarmVersion" to (alarms.lastOrNull()?.version ?: 0),
            "externalAlarmVersions" to alarms.map(UpsAlarm::version),
        )
        val publishedRevision = if (shared == null) {
            available = false
            graph.publish(deliveries, scenario.clock(second), decision, stale)
            saveCursor(step)
            nextRevision
        } else {
            val current = shared.resolve()
            current?.let(::requireCheckpoint)
            if (current != null && current.step == step &&
                current.publishedAlarmVersions() == alarms?.map(UpsAlarm::version)) current.id else {
                check((current?.step ?: -1) == step - 1 || current?.step == step) { "UPS checkpoint is not at the previous step" }
                shared.cleanUnpublished()
                graph.publish(deliveries, scenario.clock(second), decision, stale, nextRevision)
                shared.publish(current, nextRevision, checkpointKey(), step, nextSnapshot)
                nextRevision
            }
        }
        snapshot = nextSnapshot + ("revision" to publishedRevision)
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

    override fun close() { queueProcessor?.close(); lockChannel.close() }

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
            val token = env["DCAI_UPS_ALARM_TOKEN"]
            val queued = env["DCAI_UPS_INGRESS_MODE"] == "queued"
            require(!queued || (role == "writer" && token != null)) { "Queued UPS processing requires the shared writer and alarm contract" }
            require(token == null || (role == "writer" && scenario == UpsScenario.NORMAL && token.length in 16..128)) {
                "External UPS ingress requires a shared normal-scenario writer and an alarm token"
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
                update("native-ko-v1".toByteArray())
                if (token != null) update("ups-external-alarm-v1".toByteArray())
                if (backgroundCases > 0) update("background-v1:$backgroundCases".toByteArray())
            }
            val graph = UpsSimulationGraph(repoRoot, FileSourceExtractLoader().load(fixture),
                FusekiNamedGraphWriter(FusekiGraphStoreConfig(fuseki.datasetUrl, credentials = fuseki.credentials)), fuseki, backgroundCases)
            val lock = FileChannel.open(state.resolve("writer.lock"), StandardOpenOption.CREATE, StandardOpenOption.WRITE)
            try {
                checkNotNull(lock.tryLock()) { "UPS simulation already owns this state directory" }
                return UpsIngestionSimulation(UpsIngestionScenario(schedule, scenario), mode == IngestionMode.AUTOMATIC,
                    graph, state.resolve("cursor"), lock, HexFormat.of().formatHex(digest.digest()),
                    if (role == "writer") SharedUpsRevisions(fuseki) else null, token,
                    if (queued) RabbitUpsAlarmTransport.fromEnvironment(env) else null,
                    if (queued) checkNotNull(UpsPendingReceipts.fromEnvironment(env)) else null) to fuseki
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
