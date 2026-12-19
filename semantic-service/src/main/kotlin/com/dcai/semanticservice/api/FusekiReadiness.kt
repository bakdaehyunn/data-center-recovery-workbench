package com.dcai.semanticservice.api

import com.dcai.semanticservice.graph.FusekiReadOnlyConfig
import com.dcai.semanticservice.query.FusekiQueryFailure
import com.dcai.semanticservice.query.FusekiQueryTransport
import org.apache.jena.riot.ResultSetMgr
import org.apache.jena.riot.resultset.ResultSetLang
import java.util.concurrent.TimeUnit

internal class FusekiReadiness(config: FusekiReadOnlyConfig) {
    private val transport = FusekiQueryTransport(config)
    private var lastCheck: Check? = null

    @Synchronized
    fun status(): String {
        val previous = lastCheck
        if (previous != null && System.nanoTime() - previous.finished < TimeUnit.SECONDS.toNanos(3)) {
            return previous.status
        }
        val status = try {
            val result = transport.read("ASK WHERE { VALUES ?probe { 1 } }", TimeUnit.SECONDS.toNanos(1))
            if (ResultSetMgr.readBoolean(result.inputStream(), ResultSetLang.RS_JSON)) "ready" else "result_contract_error"
        } catch (error: FusekiQueryFailure) {
            error.kind.code
        } catch (_: RuntimeException) {
            "readiness_check_failed"
        }
        lastCheck = Check(System.nanoTime(), status)
        return status
    }

    private data class Check(val finished: Long, val status: String)
}
