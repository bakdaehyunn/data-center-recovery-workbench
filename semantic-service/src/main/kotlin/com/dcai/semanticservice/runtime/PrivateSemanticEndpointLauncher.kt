package com.dcai.semanticservice.runtime

import com.dcai.semanticservice.api.PrivateSemanticQueryEndpointServer
import com.dcai.semanticservice.api.PrivateSemanticQueryEndpointServerConfig
import com.dcai.semanticservice.api.PrivateSemanticEndpointComposition
import java.nio.file.Path
import com.dcai.semanticservice.graph.FusekiReadOnlyConfig
import com.dcai.semanticservice.simulation.UpsIngestionSimulation
import com.dcai.semanticservice.simulation.SharedUpsRevisions
import com.dcai.semanticservice.simulation.UpsAlarmReceiverServer
import com.dcai.semanticservice.simulation.UpsPendingReceipts

object PrivateSemanticEndpointLauncher {
    fun serve(
        repoRoot: Path,
        options: SemanticServiceRuntimeOptions,
    ) {
        require(options.servePrivateQueryEndpoint) {
            "Private endpoint launcher requires --serve-private-query-endpoint"
        }
        val environment = System.getenv()
        if (environment["DCAI_UPS_SIMULATION_ROLE"] == "receiver") {
            UpsAlarmReceiverServer.serve(environment, options.privateEndpointHost, options.privateEndpointPort)
            return
        }
        val simulation = UpsIngestionSimulation.fromEnvironment(repoRoot, environment)
        val sharedReaderConfig = if (environment["DCAI_UPS_SIMULATION_ROLE"] == "reader")
            UpsIngestionSimulation.datasetConfig(environment) else null
        val server = PrivateSemanticEndpointComposition
            .createServer(
                repoRoot = repoRoot,
                fusekiConfig = simulation?.second ?: sharedReaderConfig ?: FusekiReadOnlyConfig.fromEnvironment(),
                upsSimulation = simulation?.first,
                sharedUpsRevisions = sharedReaderConfig?.let { SharedUpsRevisions(it, UpsPendingReceipts.fromEnvironment(environment)) } ?: simulation?.first?.shared,
                cacheEnvironment = environment,
                config = PrivateSemanticQueryEndpointServerConfig(
                    host = options.privateEndpointHost,
                    port = options.privateEndpointPort,
                ),
            )
            .start()

        println("DCAI Semantic Service")
        println("mode=private-semantic-query-endpoint")
        println("repoRoot=$repoRoot")
        println("privateEndpointUrl=http://${server.address.hostString}:${server.address.port}/semantic/query/{queryId}")
        println("publicEndpointExposure=false")
        Runtime.getRuntime().addShutdownHook(Thread { server.close() })
        Thread.currentThread().join()
    }
}
