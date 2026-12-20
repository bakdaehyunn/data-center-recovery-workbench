FROM gradle:8.10.2-jdk17 AS build
WORKDIR /app
COPY semantic-service/build.gradle.kts semantic-service/settings.gradle.kts semantic-service/gradle.properties ./
COPY semantic-service/src ./src
RUN gradle --no-daemon installDist

FROM eclipse-temurin:17-jre
WORKDIR /workspace
COPY --from=build /app/build/install/dcai-semantic-service /opt/dcai
COPY fixtures ./fixtures
COPY queries ./queries
COPY semantic-service/boundary-contract.ttl semantic-service/cutover-readiness.ttl semantic-service/endpoint-readiness.ttl ./semantic-service/
COPY shapes ./shapes
COPY ontology ./ontology
COPY rdf-mapping ./rdf-mapping
COPY reasoning ./reasoning
ENTRYPOINT ["/opt/dcai/bin/dcai-semantic-service", "--repo-root=/workspace", "--serve-private-query-endpoint"]
