package com.dcai.semanticservice.simulation

import com.dcai.semanticservice.graph.FusekiReadOnlyConfig
import com.dcai.semanticservice.graph.FusekiGraphStoreConfig
import com.dcai.semanticservice.graph.FusekiNamedGraphWriter
import com.dcai.semanticservice.graph.ManagedGraphKind
import com.dcai.semanticservice.query.FusekiQueryTransport
import com.google.gson.GsonBuilder
import com.google.gson.ToNumberPolicy
import com.google.gson.reflect.TypeToken
import org.apache.jena.query.ParameterizedSparqlString
import org.apache.jena.riot.ResultSetMgr
import org.apache.jena.riot.resultset.ResultSetLang
import java.time.Duration
import java.time.Instant

class SharedUpsRevisions internal constructor(config: FusekiReadOnlyConfig, private val pendingReceipts: UpsPendingReceipts? = null) {
    private val query = FusekiQueryTransport(config)
    private val writer = FusekiNamedGraphWriter(FusekiGraphStoreConfig(config.datasetUrl, credentials = config.credentials))
    private val json = GsonBuilder().serializeNulls().setObjectToNumberStrategy(ToNumberPolicy.LONG_OR_DOUBLE).create()
    private val payloadType = object : TypeToken<Map<String, Any?>>() {}.type

    internal data class Revision(
        val id: String,
        val active: Boolean,
        val checkpoint: String,
        val step: Int,
        val payload: Map<String, Any?>,
    ) {
        val graphs = GRAPH_KINDS.map { it.prefix + id }
    }

    internal fun resolve(id: String? = null): Revision? {
        if (id != null && !ID.matches(id)) return null
        val target = if (id == null) "BIND(?active AS ?revision)" else "VALUES ?revision { ${iri(id)} }"
        return select("""
            SELECT ?revision ?active ?checkpoint ?step ?json ?lastContact WHERE {
              GRAPH <$META> {
                <$STATE> <urn:ups:active> ?active ; <urn:ups:lastContact> ?lastContact .
                $target
                ?revision <urn:ups:checkpoint> ?checkpoint ; <urn:ups:step> ?step ; <urn:ups:payload> ?json .
                OPTIONAL { ?revision <urn:ups:expires> ?expires }
                FILTER (?revision = ?active || (BOUND(?expires) && ?expires > NOW()))
              }
            }
        """).singleOrNull()?.let { row ->
            val revision = row.getResource("revision").uri.removePrefix(REVISION_PREFIX)
            check(ID.matches(revision))
            val stored: Map<String, Any?> = json.fromJson(row.getLiteral("json").string, payloadType)
            check(stored["revision"] == revision)
            val contact = Instant.parse(row.getLiteral("lastContact").lexicalForm)
            val source = stored["validationSource"] as? Map<*, *> ?: error("Missing validation source")
            val unavailable = source["status"] != "CURRENT" ||
                (stored["completed"] != true && Duration.between(contact, Instant.now()).seconds >= 15)
            val validationVisible = if (!unavailable) stored else stored + mapOf(
                "status" to "UNKNOWN", "approvalId" to null,
                "validationSource" to mapOf(
                    "status" to if (source["status"] == "DISCONNECTED") "DISCONNECTED" else "STALE",
                    "lastSuccessAt" to source["lastSuccessAt"],
                ),
            )
            val alarmVersion = (stored["externalAlarmVersion"] as? Number)?.toInt()
            val health = alarmVersion?.let {
                val journal = UpsAlarmJournal(this).health(it)
                val queue = pendingReceipts?.let { runCatching { it.summary() }.getOrNull() }
                if (pendingReceipts == null || queue?.count == 0L) journal
                else journal + mapOf(
                    "status" to (if (journal["status"] == "CONFLICT") "CONFLICT" else "CATCHING_UP"),
                    "queueStatus" to "PENDING_OR_UNAVAILABLE",
                    "queueReceiptSummary" to queue?.let { summary -> mapOf(
                        "unconfirmed" to summary.unconfirmed, "queued" to summary.queued,
                        "quarantined" to summary.quarantined, "oldestAt" to summary.oldestAt,
                    ) },
                )
            }
            val visible = if (health == null) validationVisible else validationVisible + ("alarmSource" to health) +
                if (health["status"] == "CURRENT") emptyMap() else mapOf("status" to "UNKNOWN", "approvalId" to null)
            Revision(revision, row.getResource("active").uri == REVISION_PREFIX + revision,
                row.getLiteral("checkpoint").string, row.getLiteral("step").int, visible)
        }
    }

    internal fun verifyDataset() {
        val allowed = GRAPH_KINDS.joinToString("|") { it.prefix }
        check(!ask("""
            ASK { { ?s ?p ?o } UNION {
              GRAPH ?graph { ?s ?p ?o }
              FILTER (?graph NOT IN (<$META>, <$UPS_ALARM_GRAPH>) && !REGEX(STR(?graph), "^($allowed)${ID.pattern}${'$'}"))
            } }
        """)) { "Shared UPS revisions require their own Fuseki dataset" }
    }

    internal fun ready(): String = runCatching {
        val current = resolve() ?: return "simulation_unavailable"
        val requiredGraphs = current.graphs.joinToString("\n") { "FILTER EXISTS { GRAPH <$it> { ?s ?p ?o } }" }
        if (ask("ASK { $requiredGraphs }")) "ready"
        else "simulation_graph_incomplete"
    }.getOrDefault("simulation_unavailable")

    internal fun publish(previous: Revision?, id: String, checkpoint: String, step: Int, payload: Map<String, Any?>) {
        val now = Instant.now()
        val before = if (previous == null) {
            "FILTER NOT EXISTS { GRAPH <$META> { <$STATE> <urn:ups:active> ?other } }"
        } else """
            GRAPH <$META> {
              <$STATE> <urn:ups:active> ${iri(previous.id)} ; <urn:ups:lastContact> ?oldContact .
              ${iri(previous.id)} <urn:ups:checkpoint> ?expectedCheckpoint ; <urn:ups:step> ${previous.step} .
              FILTER (?expectedCheckpoint = ?checkpoint)
            }
        """
        val retired = previous?.let { "${iri(it.id)} <urn:ups:expires> ?expires ." }.orEmpty()
        val staged = GRAPH_KINDS.joinToString("\n") { "FILTER EXISTS { GRAPH <${it.prefix}$id> { ?s ?p ?o } }" }
        val sparql = ParameterizedSparqlString("""
            DELETE { GRAPH <$META> { <$STATE> <urn:ups:active> ?oldRevision ; <urn:ups:lastContact> ?oldContact } }
            INSERT { GRAPH <$META> {
              <$STATE> <urn:ups:active> ${iri(id)} ; <urn:ups:lastContact> ?now .
              ${iri(id)} <urn:ups:checkpoint> ?checkpoint ; <urn:ups:step> $step ;
                <urn:ups:publishedAt> ?now ; <urn:ups:payload> ?payload .
              $retired
            } }
            WHERE { $before $staged }
        """).apply {
            previous?.let { setIri("oldRevision", REVISION_PREFIX + it.id) }
            setLiteral("checkpoint", checkpoint)
            setLiteral("payload", json.toJson(payload))
            setParam("now", dateTime(now))
            setParam("expires", dateTime(now.plusSeconds(60)))
        }
        val publication = runCatching { update(sparql.toString()) }
        // A lost response can follow a committed transaction. Confirm before advancing the source.
        if (resolve()?.id == id) return
        publication.getOrThrow()
        error("UPS publication no longer owns the expected checkpoint")
    }

    internal fun heartbeat(id: String) {
        update("""
            DELETE { GRAPH <$META> { <$STATE> <urn:ups:lastContact> ?old } }
            INSERT { GRAPH <$META> { <$STATE> <urn:ups:lastContact> ?now } }
            WHERE { GRAPH <$META> { <$STATE> <urn:ups:active> ${iri(id)} ; <urn:ups:lastContact> ?old } BIND(NOW() AS ?now) }
        """)
    }

    internal fun cleanRetired() {
        val retired = select("""
            SELECT ?revision WHERE { GRAPH <$META> {
              <$STATE> <urn:ups:active> ?active .
              ?revision <urn:ups:expires> ?expires .
              FILTER (?revision != ?active && ?expires <= "${Instant.now().minusSeconds(15)}"^^<$DATE_TIME>)
            } }
        """)
        retired.forEach { row ->
            val id = row.getResource("revision").uri.removePrefix(REVISION_PREFIX)
            val revision = iri(id)
            val drops = GRAPH_KINDS.joinToString(";\n") { "DROP SILENT GRAPH <${it.prefix}$id>" }
            update("$drops; DELETE WHERE { GRAPH <$META> { $revision ?p ?o } }")
        }
    }

    // The only writer calls this at startup or before allocating a new candidate.
    // Published revisions, including those in their deletion grace interval, keep metadata.
    internal fun cleanUnpublished() {
        val graphs = select("""
            SELECT DISTINCT ?graph WHERE {
              GRAPH ?graph { ?s ?p ?o }
              FILTER (?graph NOT IN (<$META>, <$UPS_ALARM_GRAPH>))
              BIND(IRI(CONCAT("$REVISION_PREFIX", REPLACE(STR(?graph), "^urn:dcai:graph:[^:]+:", ""))) AS ?revision)
              FILTER NOT EXISTS { GRAPH <$META> { ?revision <urn:ups:checkpoint> ?checkpoint } }
            }
        """)
        graphs.forEach { row ->
            val graph = row.getResource("graph").uri
            val kind = GRAPH_KINDS.single { graph.startsWith(it.prefix) }
            check(ID.matches(graph.removePrefix(kind.prefix)))
            update("""
                DELETE { GRAPH <$graph> { ?s ?p ?o } }
                WHERE { GRAPH <$graph> { ?s ?p ?o }
                    FILTER NOT EXISTS { GRAPH <$META> {
                        ${iri(graph.removePrefix(kind.prefix))} <urn:ups:checkpoint> ?checkpoint
                    } }
                }
            """)
        }
    }

    internal fun select(sparql: String) = ResultSetMgr.read(query.read(sparql, TIMEOUT.toNanos()).inputStream(),
        ResultSetLang.RS_JSON).let { result ->
        try { result.asSequence().toList() } finally { result.close() }
    }

    private fun ask(sparql: String) =
        ResultSetMgr.readBoolean(query.read(sparql, TIMEOUT.toNanos()).inputStream(), ResultSetLang.RS_JSON)

    internal fun update(sparql: String) = writer.updateDataset(sparql)

    private fun iri(id: String): String {
        require(ID.matches(id))
        return "<$REVISION_PREFIX$id>"
    }

    private fun dateTime(value: Instant) = org.apache.jena.graph.NodeFactory.createLiteralDT(
        value.toString(), org.apache.jena.datatypes.xsd.XSDDatatype.XSDdateTime,
    )

    private companion object {
        val TIMEOUT: Duration = Duration.ofSeconds(5)
        val ID = Regex("ups-[0-9a-f-]{36}-[0-9]+")
        val GRAPH_KINDS = listOf(ManagedGraphKind.SOURCE, ManagedGraphKind.CANONICAL, ManagedGraphKind.PROVENANCE,
            ManagedGraphKind.REASONING_AUDIT, ManagedGraphKind.REASONING)
        const val META = "urn:ups:revisions"
        const val STATE = "urn:ups:state"
        const val REVISION_PREFIX = "urn:ups:revision:"
        const val DATE_TIME = "http://www.w3.org/2001/XMLSchema#dateTime"
    }
}
