import {
  Edits, Filters, LocalDate, OntologyEditFunction, Timestamp, UserFacingError,
} from "@foundry/functions-api";
import { Uuid } from "@foundry/functions-utils";
import {
  Objects, VehicleManagementByProjectTable1, VmVehicleProjectionByProject, VmVehiclesProjectHistorization,
} from "@foundry/ontology-api";

export class VehicleManagementFunctions {
  @Edits(VehicleManagementByProjectTable1, VmVehicleProjectionByProject, VmVehiclesProjectHistorization)
  @OntologyEditFunction()
  public async addProjectedStatus(
    project: VehicleManagementByProjectTable1,
    status: string,
    startDate: LocalDate,
    endDate: LocalDate,
    operational?: string,
    currentUser?: string,
  ): Promise<void> {
    const PROJECTION_SOURCE = "Timeline_view Projection";
    const OPERATIONAL_VALUES = ["25%", "50%", "75%"];

    function calendarDay(date?: LocalDate, legacyTime?: Timestamp): number | undefined {
      if (date) return date.toJsDate().getTime();
      return legacyTime?.toJsDate().setUTCHours(0, 0, 0, 0);
    }

    const projectKey = project.pk;
    const vehicleKey = project.pkLink;
    const projectName = project.projectConecned;
    if (!projectKey || !vehicleKey || !projectName) {
      throw new UserFacingError("The association is missing its vehicle or project reference.");
    }

    // Match the widget's legacy aliases while retaining catalogue validation.
    function statusKey(value: string): string {
      const key = value.trim().replace(/\s+/g, " ").replace(/\s*\/\s*/g, "/").toLowerCase();
      return key === "shipment" ? "in transit/shipment" : key;
    }

    const selectedStatus = status?.trim();
    if (!selectedStatus) throw new UserFacingError("Select a projected status.");
    if (!startDate || !endDate) throw new UserFacingError("Enter both projection dates.");
    const startDay = startDate.toJsDate().getTime();
    const endDay = endDate.toJsDate().getTime();
    if (endDay < startDay) throw new UserFacingError("End date must be on or after start date.");

    const isPartial = selectedStatus.toLowerCase() === "functional partial";
    if (isPartial && (!operational || !OPERATIONAL_VALUES.includes(operational))) {
      throw new UserFacingError("Functional Partial requires 25%, 50%, or 75% Operational.");
    }
    const percentage = isPartial ? operational : undefined;

    const [allowedStatuses, projections, projectionHistory] = await Promise.all([
      Objects.search().hiddenVehicleManagementDropdownMapping().allAsync(),
      Objects.search().vmVehicleProjectionByProject()
        .filter(row => row.projectPk.exactMatch(projectKey))
        .allAsync(),
      Objects.search().vmVehiclesProjectHistorization()
        .filter(row => Filters.and(
          row.hitorizationSource.exactMatch(PROJECTION_SOURCE),
          Filters.or(
            row.projectPk.exactMatch(projectKey),
            Filters.and(row.vehiclePk.exactMatch(vehicleKey), row.projectConcerned.exactMatch(projectName)),
          ),
        ))
        .allAsync(),
    ]);
    if (!allowedStatuses.some(row => row.newStatus && statusKey(row.newStatus) === statusKey(selectedStatus))) {
      throw new UserFacingError("The selected project status is not allowed.");
    }

    // Older Gantt entries can lack an association key. A populated key takes precedence.
    const historyById = new Map<string, VmVehiclesProjectHistorization>();
    for (const record of projectionHistory) {
      if (!record.projectPk || record.projectPk === projectKey) historyById.set(record.primaryKey_, record);
    }

    function checkOverlap(first?: number, last?: number): void {
      if (first === undefined || last === undefined || last < first) {
        throw new UserFacingError("An existing projection has missing or invalid dates.");
      }
      if (startDay <= last && first <= endDay) {
        throw new UserFacingError("A projection already exists on the selected dates for this vehicle and project.");
      }
    }

    for (const projection of projections) {
      const linked = projection.historyRecordId ? historyById.get(projection.historyRecordId) : undefined;
      checkOverlap(
        calendarDay(projection.startDate ?? linked?.startDateProjection, linked?.statusStartTime),
        calendarDay(projection.endDate ?? linked?.endDateProjection, linked?.statusEndTime),
      );
      if (linked) historyById.delete(linked.primaryKey_);
    }
    for (const record of historyById.values()) {
      checkOverlap(
        calendarDay(record.startDateProjection, record.statusStartTime),
        calendarDay(record.endDateProjection, record.statusEndTime),
      );
    }

    const now = Timestamp.now();
    const key = Uuid.random();
    const projection = Objects.create().vmVehicleProjectionByProject(key);
    projection.projectPk = projectKey;
    projection.projectConcerned = projectName;
    projection.vehicleTitle = vehicleKey;
    projection.actionStatus = selectedStatus;
    projection.actionType = "Real";
    projection.projectionStatus = "Projection Status";
    projection.startDate = startDate;
    projection.endDate = endDate;
    projection.opertional = percentage;
    projection.creator = currentUser;
    projection.creationTimestamp = now;

    // The Gantt uses timestamps. End at the next midnight to include the whole end date.
    const history = Objects.create().vmVehiclesProjectHistorization(key);
    history.projectPk = projectKey;
    history.projectConcerned = projectName;
    history.vehiclePk = vehicleKey;
    history.vin = project.vin;
    history.status = selectedStatus;
    history.operational = percentage;
    history.hitorizationSource = PROJECTION_SOURCE;
    history.projectStatus = "Projection status";
    history.startDateProjection = startDate;
    history.endDateProjection = endDate;
    history.statusStartTime = Timestamp.fromJsDate(startDate.toJsDate());
    history.statusEndTime = Timestamp.fromJsDate(endDate.plusDays(1).toJsDate());
    history.creator = currentUser;
    history.user = currentUser;
    history.modificationTimestamp = now;
    projection.historyRecordId = history.primaryKey_;
    project.vmVehiclesProjectHistorizations.add(history);

    // With Action snapshot isolation, concurrent adds for this association conflict and revalidate on retry.
    project.modificationTimestamp = now;
  }

  @Edits(VehicleManagementByProjectTable1, VmVehicleProjectionByProject, VmVehiclesProjectHistorization)
  @OntologyEditFunction()
  public async editProjectedStatus(
    project: VehicleManagementByProjectTable1,
    projection: VmVehicleProjectionByProject,
    status: string,
    startDate: LocalDate,
    endDate: LocalDate,
    operational?: string,
    currentUser?: string,
  ): Promise<void> {
    const projectKey = project.pk;
    const vehicleKey = project.pkLink;
    const projectName = project.projectConecned;
    const historyId = projection.historyRecordId;
    const source = "Timeline_view Projection";
    if (!projectKey || !vehicleKey || !projectName || projection.projectPk !== projectKey || !historyId) {
      throw new UserFacingError("Select a projection with linked history for this vehicle and project.");
    }

    // Match the widget's legacy aliases while retaining catalogue validation.
    function statusKey(value: string): string {
      const key = value.trim().replace(/\s+/g, " ").replace(/\s*\/\s*/g, "/").toLowerCase();
      return key === "shipment" ? "in transit/shipment" : key;
    }

    const selectedStatus = status?.trim();
    if (!selectedStatus) throw new UserFacingError("Select a projected status.");
    if (!startDate || !endDate) throw new UserFacingError("Enter both projection dates.");
    const startDay = startDate.toJsDate().getTime();
    const endDay = endDate.toJsDate().getTime();
    if (endDay < startDay) throw new UserFacingError("End date must be on or after start date.");
    const isPartial = selectedStatus.toLowerCase() === "functional partial";
    if (isPartial && (!operational || !["25%", "50%", "75%"].includes(operational))) {
      throw new UserFacingError("Functional Partial requires 25%, 50%, or 75% Operational.");
    }
    const percentage = isPartial ? operational : undefined;

    const [allowedStatuses, projections, projectionHistory, linkedProjections] = await Promise.all([
      Objects.search().hiddenVehicleManagementDropdownMapping().allAsync(),
      Objects.search().vmVehicleProjectionByProject()
        .filter(row => row.projectPk.exactMatch(projectKey))
        .allAsync(),
      Objects.search().vmVehiclesProjectHistorization()
        .filter(row => Filters.and(
          row.hitorizationSource.exactMatch(source),
          Filters.or(
            row.projectPk.exactMatch(projectKey),
            Filters.and(row.vehiclePk.exactMatch(vehicleKey), row.projectConcerned.exactMatch(projectName)),
          ),
        ))
        .allAsync(),
      Objects.search().vmVehicleProjectionByProject()
        .filter(row => row.historyRecordId.exactMatch(historyId))
        .orderBy(row => row.historyRecordId.asc()).takeAsync(2),
    ]);
    if (!allowedStatuses.some(row => row.newStatus && statusKey(row.newStatus) === statusKey(selectedStatus))) {
      throw new UserFacingError("The selected project status is not allowed.");
    }

    const historyById = new Map<string, VmVehiclesProjectHistorization>();
    for (const record of projectionHistory) {
      if (!record.projectPk || record.projectPk === projectKey) historyById.set(record.primaryKey_, record);
    }
    const history = historyById.get(historyId);
    if (!history || linkedProjections.length !== 1 || linkedProjections[0].primaryKey_ !== projection.primaryKey_) {
      throw new UserFacingError("The projection does not have a unique linked Gantt entry for this association.");
    }
    historyById.delete(historyId);

    function calendarDay(date?: LocalDate, legacyTime?: Timestamp): number | undefined {
      return date?.toJsDate().getTime() ?? legacyTime?.toJsDate().setUTCHours(0, 0, 0, 0);
    }

    function checkOverlap(first?: number, last?: number): void {
      if (first === undefined || last === undefined || last < first) {
        throw new UserFacingError("An existing projection has missing or invalid dates.");
      }
      if (startDay <= last && first <= endDay) {
        throw new UserFacingError("A projection already exists on the selected dates for this vehicle and project.");
      }
    }

    for (const other of projections) {
      if (other.primaryKey_ === projection.primaryKey_) continue;
      const linked = other.historyRecordId ? historyById.get(other.historyRecordId) : undefined;
      checkOverlap(
        calendarDay(other.startDate ?? linked?.startDateProjection, linked?.statusStartTime),
        calendarDay(other.endDate ?? linked?.endDateProjection, linked?.statusEndTime),
      );
      if (linked) historyById.delete(linked.primaryKey_);
    }
    for (const record of historyById.values()) {
      checkOverlap(
        calendarDay(record.startDateProjection, record.statusStartTime),
        calendarDay(record.endDateProjection, record.statusEndTime),
      );
    }

    const now = Timestamp.now();
    projection.actionStatus = selectedStatus;
    projection.startDate = startDate;
    projection.endDate = endDate;
    projection.opertional = percentage;

    // Populate the association key on legacy entries found by vehicle and project name.
    history.projectPk = projectKey;
    history.status = selectedStatus;
    history.operational = percentage;
    history.startDateProjection = startDate;
    history.endDateProjection = endDate;
    history.statusStartTime = Timestamp.fromJsDate(startDate.toJsDate());
    history.statusEndTime = Timestamp.fromJsDate(endDate.plusDays(1).toJsDate());
    history.modificationTimestamp = now;
    if (currentUser?.trim()) history.user = currentUser;
    project.modificationTimestamp = now;
  }

  @Edits(VehicleManagementByProjectTable1, VmVehicleProjectionByProject, VmVehiclesProjectHistorization)
  @OntologyEditFunction()
  public async deleteProjectedStatus(
    project: VehicleManagementByProjectTable1,
    projection: VmVehicleProjectionByProject,
  ): Promise<void> {
    const projectKey = project.pk;
    const historyId = projection.historyRecordId;
    if (!projectKey || !project.pkLink || !project.projectConecned || projection.projectPk !== projectKey || !historyId) {
      throw new UserFacingError("Select a projection with linked history for this vehicle and project.");
    }

    const [histories, linkedProjections] = await Promise.all([
      Objects.search().vmVehiclesProjectHistorization()
        .filter(row => row.primaryKey_.exactMatch(historyId)).allAsync(),
      Objects.search().vmVehicleProjectionByProject()
        .filter(row => row.historyRecordId.exactMatch(historyId))
        .orderBy(row => row.historyRecordId.asc()).takeAsync(2),
    ]);
    const history = histories[0];
    const sameAssociation = history?.projectPk ? history.projectPk === projectKey
      : history?.vehiclePk === project.pkLink && history?.projectConcerned === project.projectConecned;
    if (histories.length !== 1 || !history || history.hitorizationSource !== "Timeline_view Projection" || !sameAssociation
      || linkedProjections.length !== 1 || linkedProjections[0].primaryKey_ !== projection.primaryKey_) {
      throw new UserFacingError("The projection does not have a unique linked Gantt entry for this association.");
    }

    history.delete();
    projection.delete();
    project.modificationTimestamp = Timestamp.now();
  }
}
