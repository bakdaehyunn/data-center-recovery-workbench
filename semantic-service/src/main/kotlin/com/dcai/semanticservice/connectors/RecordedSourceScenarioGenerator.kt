package com.dcai.semanticservice.connectors

import com.dcai.semanticservice.graph.ControlledIdentifier
import java.nio.file.Files
import java.nio.file.Path
import java.time.Instant
import kotlin.io.path.writeText

class RecordedSourceScenarioGenerator {
    fun generate(request: RecordedSourceScenarioGenerationRequest): RecordedSourceScenarioGenerationReport {
        Files.createDirectories(request.outputDirectory)
        val profile = request.profile
        val context = GenerationContext(request)

        val facilities = listOf(listOf("FAC-GEN-1", "Generated Operations Facility"))
        val zones = listOf(
            listOf("ZONE-GEN-COMPUTE", "FAC-GEN-1", "Generated Compute Hall"),
            listOf("ZONE-GEN-POWER", "FAC-GEN-1", "Generated Power Gallery"),
            listOf("ZONE-GEN-COOLING", "FAC-GEN-1", "Generated Cooling Plant"),
        )

        val assets = mutableListOf<List<String>>()
        val incidents = mutableListOf<List<String>>()
        val dependencies = mutableListOf<List<String>>()
        val workflowEvents = mutableListOf<List<String>>()
        val workOrders = mutableListOf<List<String>>()
        val validations = mutableListOf<List<String>>()
        val telemetryImpacts = mutableListOf<List<String>>()
        val scenarioInventory = mutableListOf<List<String>>()

        repeat(profile.scenarioCount) { index ->
            val scenario = context.scenario(index)
            scenarioInventory += scenario.inventoryRow()
            assets += scenario.assetRows()
            incidents += scenario.incidentRows()
            dependencies += scenario.dependencyRows()
            workflowEvents += scenario.workflowRows()
            workOrders += scenario.workOrderRows()
            validations += scenario.validationRows()
            telemetryImpacts += scenario.telemetryImpactRows()
        }

        repeat(profile.invalidIncidentRows) { index ->
            val badId = context.indexed("BAD", index)
            incidents += listOf("INC-GEN-$badId", "", "STAGE-VALIDATION", "Validation", "IN_PROGRESS", "")
        }
        repeat(profile.duplicateWorkflowRows) { index ->
            val scenarioId = context.indexed("SCN", index)
            workflowEvents += listOf(
                "WF-GEN-$scenarioId-VALIDATION",
                "INC-GEN-$scenarioId",
                "STAGE-VALIDATION",
                "Validation",
                "duplicate",
                context.time(index, minutesOffset = 9).toString(),
                "",
                "1.2",
                "0.4",
            )
        }

        val files = listOf(
            GeneratedCsv(
                "scenario_inventory.csv",
                listOf(
                    "scenarioId",
                    "incidentId",
                    "scenarioType",
                    "operationalNarrative",
                    "expectedReasoningFocus",
                    "primarySourceSystems",
                    "replayWindowStart",
                    "replayWindowEnd",
                ),
                scenarioInventory,
            ),
            GeneratedCsv("facilities.csv", listOf("facilityId", "label"), facilities),
            GeneratedCsv("zones.csv", listOf("zoneId", "facilityId", "label"), zones),
            GeneratedCsv(
                "assets.csv",
                listOf(
                    "assetId",
                    "zoneId",
                    "assetType",
                    "criticalityLevel",
                    "operationalStatus",
                    "hallId",
                    "rowId",
                    "rackId",
                    "capacityGroupId",
                    "assetClass",
                ),
                assets,
            ),
            GeneratedCsv(
                "incidents.csv",
                listOf("incidentId", "assetId", "currentStageId", "currentStageLabel", "lifecycleState", "title"),
                incidents,
            ),
            GeneratedCsv(
                "dependencies.csv",
                listOf("edgeId", "dependentAssetId", "dependencyAssetId", "dependencyRole", "impactScope", "pathId", "pathClass"),
                dependencies,
            ),
            GeneratedCsv(
                "workflow_events.csv",
                listOf("eventId", "incidentId", "enteredStageId", "enteredStageLabel", "status", "enteredAt", "exitedAt", "durationHours", "delayHours"),
                workflowEvents,
            ),
            GeneratedCsv(
                "work_orders.csv",
                listOf("workOrderId", "incidentId", "workOrderStatus", "assignedTeam", "timestamp", "confidenceState"),
                workOrders,
            ),
            GeneratedCsv(
                "validation_results.csv",
                listOf("validationId", "incidentId", "validationStatus", "timestamp", "confidenceState"),
                validations,
            ),
            GeneratedCsv(
                "telemetry_impacts.csv",
                listOf(
                    "impactId",
                    "evidenceId",
                    "incidentId",
                    "timestamp",
                    "estimatedCapacityRiskKw",
                    "affectedGpuCount",
                    "affectedRackCount",
                    "redundancyState",
                    "mitigationState",
                    "vendorState",
                    "vendorEtaAt",
                    "metricName",
                    "metricValue",
                    "metricUnit",
                    "telemetryStatus",
                    "confidenceState",
                ),
                telemetryImpacts,
            ),
        )

        request.outputDirectory.resolve("manifest.properties").writeText(
            """
            format=dcai-recorded-connector-simulation-v1
            batch.id=${request.batchId}
            sourceSystem.id=generated-recorded-source-${profile.value}
            sourceSystem.label=Generated Recorded Source Scenario ${profile.value}
            importedAt=${request.importedAt}
            connectorContract.id=recorded-source-system-contract-v1
            connectorContract.version=2026-06-mvp
            scenario.profile=${profile.value}
            scenario.seed=${request.seed}
            scenario.count=${profile.scenarioCount}
            scenario.coverage=${ScenarioType.values().joinToString(separator = "|") { it.scenarioType }}
            """.trimIndent() + "\n",
        )
        files.forEach { file ->
            request.outputDirectory.resolve(file.name).writeText(file.render())
        }

        return RecordedSourceScenarioGenerationReport(
            profile = profile,
            seed = request.seed,
            batchId = request.batchId,
            outputDirectory = request.outputDirectory,
            scenarioCount = profile.scenarioCount,
            totalRows = files.sumOf { it.rows.size },
            invalidIncidentRows = profile.invalidIncidentRows,
            duplicateWorkflowRows = profile.duplicateWorkflowRows,
            csvFiles = files.map { it.name },
        )
    }

    private data class GeneratedCsv(
        val name: String,
        val headers: List<String>,
        val rows: List<List<String>>,
    ) {
        fun render(): String {
            return (listOf(headers) + rows)
                .joinToString(separator = "\n") { row -> row.joinToString(separator = ",") }
                .plus("\n")
        }
    }

    private class GenerationContext(
        private val request: RecordedSourceScenarioGenerationRequest,
    ) {
        private val scenarioTypes = ScenarioType.values()

        fun scenario(index: Int): Scenario {
            val scenarioOrdinal = index + 1
            val scenarioId = indexed("SCN", index)
            return Scenario(
                id = scenarioId,
                ordinal = scenarioOrdinal,
                type = scenarioTypes[(request.seed + index).floorMod(scenarioTypes.size)],
                baseTime = time(index, minutesOffset = 0),
            )
        }

        fun indexed(prefix: String, index: Int): String {
            return "$prefix-${(request.seed + index + 1).toString().padStart(6, '0')}"
        }

        fun time(index: Int, minutesOffset: Long): Instant {
            return request.importedAt.plusSeconds(index.toLong() * 600L + minutesOffset * 60L)
        }

        private fun Int.floorMod(divisor: Int): Int = Math.floorMod(this, divisor)
    }

    private data class Scenario(
        val id: String,
        val ordinal: Int,
        val type: ScenarioType,
        val baseTime: Instant,
    ) {
        private val gpu = "ASSET-GEN-GPU-$id"
        private val ups = "ASSET-GEN-UPS-$id"
        private val cooling = "ASSET-GEN-CHW-$id"
        private val telemetry = "ASSET-GEN-DCIM-$id"
        private val incident = "INC-GEN-$id"
        private val hall = "HALL-GEN-${ordinal.toString().padStart(3, '0')}"
        private val row = "ROW-GEN-${ordinal.toString().padStart(3, '0')}"
        private val rack = "RACK-GEN-${ordinal.toString().padStart(3, '0')}"
        private val capacityGroup = "GPU-POD-GEN-${ordinal.toString().padStart(3, '0')}"

        fun assetRows(): List<List<String>> {
            return listOf(
                listOf(gpu, "ZONE-GEN-COMPUTE", "GPU Pod", "critical", type.gpuStatus, hall, row, rack, capacityGroup, "INFRASTRUCTURE"),
                listOf(ups, "ZONE-GEN-POWER", "UPS Feed", "critical", type.powerStatus, hall, row, "POWER-$rack", "", "POWER"),
                listOf(cooling, "ZONE-GEN-COOLING", "Chilled Water Loop", "high", type.coolingStatus, hall, "", "", "", "COOLING"),
                listOf(telemetry, "ZONE-GEN-COMPUTE", "DCIM Telemetry Bridge", "high", type.telemetryStatus, hall, row, rack, capacityGroup, "CONTROL_TELEMETRY"),
            )
        }

        fun incidentRows(): List<List<String>> {
            return listOf(listOf(incident, gpu, type.stageId, type.stageLabel, "IN_PROGRESS", type.incidentTitle))
        }

        fun dependencyRows(): List<List<String>> {
            return listOf(
                listOf("DEP-GEN-$id-POWER", gpu, ups, "power-feed", "pod", "PATH-GEN-$id-POWER", "POWER"),
                listOf("DEP-GEN-$id-COOLING", gpu, cooling, "cooling-loop", "row", "PATH-GEN-$id-COOLING", "COOLING"),
                listOf("DEP-GEN-$id-BLAST", telemetry, gpu, "telemetry-source", "pod", "PATH-GEN-$id-BLAST", "TELEMETRY"),
            )
        }

        fun workflowRows(): List<List<String>> {
            return listOf(
                listOf("WF-GEN-$id-DETECTED", incident, "STAGE-DETECTED", "Detected", "complete", baseTime.toString(), baseTime.plusSeconds(600).toString(), "0.2", "0.0"),
                listOf("WF-GEN-$id-VALIDATION", incident, "STAGE-VALIDATION", "Validation", type.validationWorkflowStatus, baseTime.plusSeconds(600).toString(), "", "1.0", type.validationDelayHours),
                listOf("WF-GEN-$id-CURRENT", incident, type.stageId, type.stageLabel, "open", baseTime.plusSeconds(1800).toString(), "", type.durationHours, type.delayHours),
            )
        }

        fun workOrderRows(): List<List<String>> {
            return listOf(
                listOf("WO-GEN-$id-FAC", incident, type.workOrderStatus, type.assignedTeam, baseTime.plusSeconds(2100).toString(), "TRUSTED"),
                listOf("WO-GEN-$id-SRE", incident, type.secondaryWorkOrderStatus, "Site Reliability", baseTime.plusSeconds(2400).toString(), type.workOrderConfidence),
            )
        }

        fun validationRows(): List<List<String>> {
            return listOf(
                listOf("VAL-GEN-$id-PRIMARY", incident, type.primaryValidationStatus, baseTime.plusSeconds(2700).toString(), "TRUSTED"),
                listOf("VAL-GEN-$id-SECONDARY", incident, type.secondaryValidationStatus, baseTime.plusSeconds(3000).toString(), type.validationConfidence),
            )
        }

        fun telemetryImpactRows(): List<List<String>> {
            return listOf(
                listOf(
                    "IMPACT-GEN-$id-CAPACITY",
                    "TEL-GEN-$id-CAPACITY",
                    incident,
                    baseTime.plusSeconds(900).toString(),
                    type.capacityRiskKw,
                    type.gpuCount,
                    type.rackCount,
                    type.redundancyState,
                    type.mitigationState,
                    type.vendorState,
                    baseTime.plusSeconds(7200).toString(),
                    type.primaryMetric,
                    type.primaryMetricValue,
                    type.primaryMetricUnit,
                    type.primaryTelemetryStatus,
                    type.telemetryConfidence,
                ),
                listOf(
                    "IMPACT-GEN-$id-WORKFLOW",
                    "TEL-GEN-$id-WORKFLOW",
                    incident,
                    baseTime.plusSeconds(1500).toString(),
                    type.secondaryCapacityRiskKw,
                    type.secondaryGpuCount,
                    type.secondaryRackCount,
                    type.secondaryRedundancyState,
                    type.secondaryMitigationState,
                    type.secondaryVendorState,
                    "",
                    type.secondaryMetric,
                    type.secondaryMetricValue,
                    type.secondaryMetricUnit,
                    type.secondaryTelemetryStatus,
                    type.secondaryTelemetryConfidence,
                ),
            )
        }

        fun inventoryRow(): List<String> {
            return listOf(
                id,
                incident,
                type.scenarioType,
                type.operationalNarrative,
                type.expectedReasoningFocus,
                type.primarySourceSystems,
                baseTime.toString(),
                baseTime.plusSeconds(7200).toString(),
            )
        }
    }

    private enum class ScenarioType(
        val incidentTitle: String,
        val stageId: String,
        val stageLabel: String,
        val gpuStatus: String,
        val powerStatus: String,
        val coolingStatus: String,
        val telemetryStatus: String,
        val validationWorkflowStatus: String,
        val validationDelayHours: String,
        val durationHours: String,
        val delayHours: String,
        val assignedTeam: String,
        val workOrderStatus: String,
        val secondaryWorkOrderStatus: String,
        val workOrderConfidence: String,
        val primaryValidationStatus: String,
        val secondaryValidationStatus: String,
        val validationConfidence: String,
        val capacityRiskKw: String,
        val gpuCount: String,
        val rackCount: String,
        val redundancyState: String,
        val mitigationState: String,
        val vendorState: String,
        val primaryMetric: String,
        val primaryMetricValue: String,
        val primaryMetricUnit: String,
        val primaryTelemetryStatus: String,
        val telemetryConfidence: String,
        val secondaryCapacityRiskKw: String,
        val secondaryGpuCount: String,
        val secondaryRackCount: String,
        val secondaryRedundancyState: String,
        val secondaryMitigationState: String,
        val secondaryVendorState: String,
        val secondaryMetric: String,
        val secondaryMetricValue: String,
        val secondaryMetricUnit: String,
        val secondaryTelemetryStatus: String,
        val secondaryTelemetryConfidence: String,
    ) {
        UPS_DEGRADATION(
            incidentTitle = "UPS 출력 저하로 인한 전원 이중화 위험",
            "STAGE-VALIDATION",
            "Validation",
            "degraded",
            "monitor",
            "stable",
            "stable",
            "open",
            "0.5",
            "2.0",
            "1.0",
            "Facilities Electrical",
            "dispatched",
            "in-progress",
            "TRUSTED",
            "power-path-confirmed",
            "awaiting-transfer-test",
            "TRUSTED",
            "390.0",
            "96",
            "4",
            "N_PLUS_0",
            "load-shed-active",
            "vendor-engaged",
            "ups-output-kw",
            "390.0",
            "kW",
            "alerting",
            "TRUSTED",
            "120.0",
            "24",
            "1",
            "N_PLUS_1",
            "capacity-watch",
            "monitoring",
            "battery-runtime-min",
            "12.0",
            "minute",
            "warning",
            "TRUSTED",
        ),
        COOLING_INSTABILITY(
            incidentTitle = "냉각수 불안정으로 GPU 성능 제한",
            "STAGE-RECOVERY",
            "Recovery",
            "degraded",
            "stable",
            "degraded",
            "stable",
            "open",
            "0.7",
            "3.0",
            "1.5",
            "Mechanical Cooling",
            "in-progress",
            "pending-verification",
            "TRUSTED",
            "cooling-loop-confirmed",
            "awaiting-temperature-stabilization",
            "TRUSTED",
            "280.0",
            "72",
            "3",
            "N_PLUS_0",
            "thermal-throttle-active",
            "vendor-engaged",
            "chw-supply-temp-c",
            "19.5",
            "celsius",
            "alerting",
            "TRUSTED",
            "95.0",
            "18",
            "1",
            "N_PLUS_1",
            "fan-curve-adjusted",
            "monitoring",
            "return-temp-c",
            "28.0",
            "celsius",
            "warning",
            "TRUSTED",
        ),
        TELEMETRY_BRIDGE_FAILURE(
            incidentTitle = "DCIM 수집 중단으로 영향 근거 확인 대기",
            "STAGE-VALIDATION",
            "Validation",
            "monitor",
            "stable",
            "stable",
            "degraded",
            "blocked",
            "1.0",
            "2.5",
            "1.5",
            "Controls Engineering",
            "blocked",
            "manual-review",
            "REVIEW_REQUIRED",
            "telemetry-gap-detected",
            "manual-confirmation-required",
            "REVIEW_REQUIRED",
            "160.0",
            "48",
            "2",
            "N_PLUS_1",
            "manual-sampling-active",
            "monitoring",
            "dcim-signal-loss",
            "9.0",
            "count",
            "degraded",
            "REVIEW_REQUIRED",
            "60.0",
            "12",
            "1",
            "N_PLUS_1",
            "telemetry-replay-pending",
            "monitoring",
            "missing-sample-window-min",
            "18.0",
            "minute",
            "degraded",
            "REVIEW_REQUIRED",
        ),
        DELAYED_WORK_ORDER(
            incidentTitle = "작업지시 배정과 현장 출동 지연",
            "STAGE-RECOVERY",
            "Recovery",
            "degraded",
            "stable",
            "stable",
            "stable",
            "delayed",
            "2.0",
            "4.0",
            "2.5",
            "Field Operations",
            "delayed",
            "awaiting-assignment",
            "REVIEW_REQUIRED",
            "field-dispatch-needed",
            "repair-window-delayed",
            "REVIEW_REQUIRED",
            "210.0",
            "64",
            "2",
            "N_PLUS_1",
            "dispatch-pending",
            "parts-review",
            "work-order-age-hours",
            "6.0",
            "hour",
            "warning",
            "TRUSTED",
            "80.0",
            "16",
            "1",
            "N_PLUS_1",
            "manual-mitigation-active",
            "monitoring",
            "engineer-assignment-delay-hours",
            "3.5",
            "hour",
            "warning",
            "REVIEW_REQUIRED",
        ),
        CONFLICTING_VALIDATION(
            incidentTitle = "검증 결과 충돌로 복구 차단",
            "STAGE-VALIDATION",
            "Validation",
            "monitor",
            "monitor",
            "stable",
            "stable",
            "open",
            "1.3",
            "2.5",
            "1.2",
            "Site Reliability",
            "manual-review",
            "conflict-review",
            "REVIEW_REQUIRED",
            "primary-validation-pass",
            "secondary-validation-conflict",
            "REVIEW_REQUIRED",
            "175.0",
            "40",
            "2",
            "N_PLUS_1",
            "validation-hold",
            "monitoring",
            "transfer-test-pass",
            "1.0",
            "boolean",
            "normal",
            "TRUSTED",
            "140.0",
            "32",
            "2",
            "N_PLUS_1",
            "evidence-review",
            "monitoring",
            "manual-check-disagree",
            "1.0",
            "boolean",
            "conflict",
            "REVIEW_REQUIRED",
        ),
        REPEATED_BLAST_RADIUS(
            incidentTitle = "반복 장애로 하위 GPU 용량 영향 확대",
            "STAGE-RECOVERY",
            "Recovery",
            "degraded",
            "monitor",
            "monitor",
            "stable",
            "open",
            "0.8",
            "3.5",
            "1.7",
            "Capacity Engineering",
            "in-progress",
            "capacity-review",
            "TRUSTED",
            "repeat-failure-observed",
            "blast-radius-review-required",
            "TRUSTED",
            "430.0",
            "128",
            "5",
            "N_PLUS_0",
            "workload-evacuation-active",
            "vendor-engaged",
            "affected-gpu-count",
            "128.0",
            "count",
            "alerting",
            "TRUSTED",
            "190.0",
            "48",
            "2",
            "N_PLUS_1",
            "capacity-buffer-reduced",
            "monitoring",
            "repeat-failure-window-days",
            "14.0",
            "day",
            "warning",
            "TRUSTED",
        ),
        RECOVERY_BLOCKER(
            incidentTitle = "최종 검증 누락과 작업지시 서명 대기",
            "STAGE-RECOVERY",
            "Recovery",
            "degraded",
            "degraded",
            "stable",
            "degraded",
            "blocked",
            "1.5",
            "5.0",
            "3.0",
            "Incident Command",
            "blocked",
            "awaiting-signoff",
            "REVIEW_REQUIRED",
            "restore-readiness-blocked",
            "missing-final-validation",
            "REVIEW_REQUIRED",
            "260.0",
            "80",
            "3",
            "N_PLUS_0",
            "restore-blocked",
            "vendor-engaged",
            "restore-readiness-score",
            "0.4",
            "ratio",
            "alerting",
            "REVIEW_REQUIRED",
            "110.0",
            "24",
            "1",
            "N_PLUS_1",
            "awaiting-signoff",
            "monitoring",
            "open-blocker-count",
            "3.0",
            "count",
            "warning",
            "REVIEW_REQUIRED",
        ),
        ;

        val scenarioType: String
            get() = name.lowercase().replace("_", "-")

        val operationalNarrative: String
            get() = when (this) {
                UPS_DEGRADATION -> "UPS 출력 저하로 GPU 팟의 전원 이중화와 처리 용량이 영향을 받습니다."
                COOLING_INSTABILITY -> "냉각수 공급이 불안정해 GPU 성능이 제한되며 복구 근거 확인이 남아 있습니다."
                TELEMETRY_BRIDGE_FAILURE -> "원격 측정 수집 경로가 끊겨 영향 범위를 신뢰하기 전에 수동 확인이 필요합니다."
                DELAYED_WORK_ORDER -> "작업 배정과 출동이 늦어져 완화 조치 중에도 현장 수리가 지연됩니다."
                CONFLICTING_VALIDATION -> "최초 검증이 통과했지만 추가 검증 근거가 충돌해 복구가 차단됩니다."
                REPEATED_BLAST_RADIUS -> "반복되는 의존 경로 장애로 여러 GPU 용량 그룹까지 영향 범위가 확대됩니다."
                RECOVERY_BLOCKER -> "최종 검증이 누락되고 작업지시 서명이 남아 있어 복구가 차단된 상태입니다."
            }

        val expectedReasoningFocus: String
            get() = when (this) {
                UPS_DEGRADATION -> "dependency-exposure|restore-readiness|capacity-risk"
                COOLING_INSTABILITY -> "recovery-blocker|thermal-risk|restore-readiness"
                TELEMETRY_BRIDGE_FAILURE -> "trust-finding|telemetry-gap|manual-validation"
                DELAYED_WORK_ORDER -> "recovery-blocker|work-order-delay|action-eligibility"
                CONFLICTING_VALIDATION -> "trust-finding|conflicting-validation|evidence-review"
                REPEATED_BLAST_RADIUS -> "blast-radius|dependency-exposure|capacity-risk"
                RECOVERY_BLOCKER -> "recovery-blocker|restore-readiness|trust-finding"
            }

        val primarySourceSystems: String
            get() = when (this) {
                UPS_DEGRADATION -> "dcim|power-monitoring|work-order"
                COOLING_INSTABILITY -> "bms|dcim|validation"
                TELEMETRY_BRIDGE_FAILURE -> "dcim|manual-rounds|validation"
                DELAYED_WORK_ORDER -> "work-order|incident-workflow|validation"
                CONFLICTING_VALIDATION -> "validation|work-order|dcim"
                REPEATED_BLAST_RADIUS -> "topology|dcim|incident-workflow"
                RECOVERY_BLOCKER -> "incident-workflow|validation|work-order"
            }
    }
}

data class RecordedSourceScenarioGenerationRequest(
    val profile: RecordedSourceScenarioProfile,
    val seed: Int,
    val outputDirectory: Path,
    val batchId: String = "generated-${profile.value}-seed-$seed",
    val importedAt: Instant = Instant.parse("2026-06-10T00:00:00Z"),
) {
    init {
        require(seed >= 0) { "seed must be non-negative" }
        ControlledIdentifier.requireRelease(batchId, "batchId")
    }
}

enum class RecordedSourceScenarioProfile(
    val value: String,
    val scenarioCount: Int,
    val invalidIncidentRows: Int,
    val duplicateWorkflowRows: Int,
) {
    DEMO("demo", scenarioCount = 4, invalidIncidentRows = 1, duplicateWorkflowRows = 1),
    MVP("mvp", scenarioCount = 48, invalidIncidentRows = 2, duplicateWorkflowRows = 2),
    STRESS("stress", scenarioCount = 600, invalidIncidentRows = 12, duplicateWorkflowRows = 12);

    companion object {
        fun fromValue(value: String): RecordedSourceScenarioProfile {
            return entries.firstOrNull { it.value == value.lowercase() }
                ?: error("Unknown recorded source scenario profile: $value")
        }
    }
}

data class RecordedSourceScenarioGenerationReport(
    val profile: RecordedSourceScenarioProfile,
    val seed: Int,
    val batchId: String,
    val outputDirectory: Path,
    val scenarioCount: Int,
    val totalRows: Int,
    val invalidIncidentRows: Int,
    val duplicateWorkflowRows: Int,
    val csvFiles: List<String>,
)
