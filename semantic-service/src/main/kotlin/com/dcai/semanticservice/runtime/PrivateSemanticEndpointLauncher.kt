package com.dcai.semanticservice.runtime

import com.dcai.semanticservice.api.PrivateSemanticQueryEndpointServer
import com.dcai.semanticservice.api.PrivateSemanticQueryEndpointServerConfig
import com.dcai.semanticservice.api.PrivateSemanticEndpointComposition
import java.nio.file.Path
import com.dcai.semanticservice.graph.FusekiReadOnlyConfig
import com.dcai.semanticservice.simulation.UpsIngestionSimulation

object PrivateSemanticEndpointLauncher {
    fun serve(
        repoRoot: Path,
        options: SemanticServiceRuntimeOptions,
    ) {
        require(options.servePrivateQueryEndpoint) {
            "Private endpoint launcher requires --serve-private-query-endpoint"
        }
        val simulation = UpsIngestionSimulation.fromEnvironment(repoRoot)
        val server = PrivateSemanticEndpointComposition
            .createServer(
                repoRoot = repoRoot,
                fusekiConfig = simulation?.second ?: FusekiReadOnlyConfig.fromEnvironment(),
                upsSimulation = simulation?.first,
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
