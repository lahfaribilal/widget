import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import { runInNewContext } from "node:vm";

// Execute the actual function body with isolated Foundry substitutes. This checks
// business behavior, not generated ontology bindings, decorators, or Action settings.
const source = stripTypeScriptTypes(readFileSync(new URL("./commissioning-update.ts", import.meta.url), "utf8")
  .replace(/^import[\s\S]*?from "@foundry\/[^"\n]+";\r?\n/gm, "")
  .replace(/  @Edits\([\s\S]*?\)\r?\n/g, "")
  .replace(/  @OntologyEditFunction\(\)\r?\n/g, "")
  .replace("export class CommissioningFunctions", "class CommissioningFunctions"));
const legacyExtension = readFileSync(new URL("./edit-function-extended.md", import.meta.url), "utf8")
  .match(/```typescript\r?\n(@Edits[\s\S]*?)\r?\n```/)[1];
const legacySource = stripTypeScriptTypes(`class LegacyFunctions {\n${legacyExtension
  .replace(/@Edits\([\s\S]*?\)\r?\n/g, "")
  .replace(/@OntologyEditFunction\(\)\r?\n/g, "")}\n}`);

class LocalDate {
  constructor(value) { this.value = value; }
  toJsDate() { return new Date(`${this.value}T00:00:00Z`); }
  static now() { return new LocalDate("2026-12-03"); }
}
class Timestamp {
  constructor(value) { this.value = new Date(value).getTime(); }
  getTime() { return this.value; }
  static now() { return new Timestamp("2026-12-03T12:00:00Z"); }
}
const date = value => new LocalDate(value);
const time = value => new Timestamp(value);
const comparable = value => value?.getTime ? value.getTime() : value;
const properties = new Proxy({}, {
  get: (_target, key) => ({
    exactMatch: value => row => row[key] === value,
    range: () => Object.fromEntries(Object.entries({
      lt: (a, b) => a < b, lte: (a, b) => a <= b,
      gt: (a, b) => a > b,
    }).map(([name, compare]) => [name, value => row =>
      row[key] !== undefined && compare(comparable(row[key]), comparable(value))])),
    desc: () => ({ key, direction: -1 }),
    asc: () => ({ key, direction: 1 }),
  }),
});
class Query {
  constructor(rows) { this.rows = rows; }
  filter(build) { return new Query(this.rows.filter(build(properties))); }
  orderBy(build) {
    const { key, direction } = build(properties);
    return new Query([...this.rows].sort((a, b) =>
      (comparable(a[key]) - comparable(b[key])) * direction));
  }
  async takeAsync(limit) { return this.rows.slice(0, limit); }
}

function fixture() {
  const linked = [], created = [];
  const vehicle = {
    title: "vehicle-1", creator: "creator", projectConcerned: ["Other", "Project A"],
    status: ["Scrapped", "Customer Usage"], historic: "Keep history", location: "Keep location",
    technicalEvents: ["Keep event"], troubleshooting: "Keep troubleshooting",
  };
  const project = {
    pk: "association-1", pkLink: vehicle.title, projectConecned: "Project A", vin: "VIN1",
    status: "Customer Usage", comInTheory: date("2026-11-01"), comOutTheory: date("2026-12-01"),
    comInReal: date("2026-11-20"),
    vmVehiclesProjectHistorizations: { add: record => linked.push(record) },
  };
  const previous = {
    primaryKey_: "previous", projectPk: project.pk, hitorizationSource: "TimeLine_View",
    statusStartTime: time("2026-11-20T12:00:00Z"),
  };
  const db = {
    vehicles: [vehicle], histories: [previous], projections: [],
    statuses: ["Customer Usage", "Functional Partial", "Blocking point"].map(newStatus => ({ newStatus })),
  };
  let id = 0;
  const context = {
    LocalDate, Timestamp, UserFacingError: class extends Error {}, Uuid: { random: () => `new-${++id}` },
    Filters: { and: (...predicates) => row => predicates.every(predicate => predicate(row)),
      or: (...predicates) => row => predicates.some(predicate => predicate(row)) },
    Objects: {
      search: () => ({
        hiddenVehicleManagementDropdownMapping: () => new Query(db.statuses),
        vmVehicleManagementMain: () => new Query(db.vehicles),
        vmVehiclesProjectHistorization: () => new Query(db.histories),
        vmVehicleProjectionByProject: () => new Query(db.projections),
      }),
      create: () => ({ vmVehiclesProjectHistorization: primaryKey_ => {
        const record = { primaryKey_ }; created.push(record); return record;
      } }),
    },
  };
  runInNewContext(`${source}\n${legacySource}\nglobalThis.FunctionClass = CommissioningFunctions;
    globalThis.LegacyClass = LegacyFunctions;`, context);
  const functions = new context.FunctionClass();
  const edit = (fields, values = {}, association = project) => functions.updateCommissioning(association, fields, "actor",
    values.status, values.operational, values.comInTheory, values.comOutTheory,
    values.comInReal, values.comOutReal, values.historic);
  const legacy = new context.LegacyClass();
  return { edit, legacy, project, vehicle, previous, db, created, linked };
}

test("date-only edits preserve status, vehicle data, and timeline; audit the resulting dates", async () => {
  const f = fixture();
  const statuses = f.vehicle.status;
  await f.edit(["comOutReal"], { comOutReal: date("2026-12-02"), status: "Blocking point" });
  assert.equal(f.project.comOutReal.value, "2026-12-02");
  assert.equal(f.project.status, "Customer Usage");
  assert.equal(f.vehicle.status, statuses);
  assert.equal(f.vehicle.location, "Keep location");
  assert.equal(f.previous.statusEndTime, undefined);
  assert.equal(f.created.length, 1);
  assert.equal(f.created[0].hitorizationSource, "Commissioning_Update");
  assert.equal(f.created[0].comInTheory, f.project.comInTheory);
  assert.equal(f.created[0].comOutReal, f.project.comOutReal);
  assert.equal(f.created[0].user, "actor");
  assert.equal(f.created[0].location, "Keep location");
  assert.equal(f.linked[0], f.created[0]);
});

test("listed dates can be explicitly cleared without changing other dates", async () => {
  const f = fixture();
  await f.edit(["comOutTheory"]);
  assert.equal(f.project.comOutTheory, undefined);
  assert.equal(f.project.comInTheory.value, "2026-11-01");
});

test("status update synchronizes one vehicle entry and links two distinct history records", async () => {
  const f = fixture();
  await f.edit(["status", "_Operationnal"], { status: "Functional Partial", operational: "25%" });
  assert.equal(f.project.status, "Functional Partial");
  assert.equal(f.project._Operationnal, "25%");
  assert.deepEqual([...f.vehicle.status], ["Scrapped", "Functional Partial"]);
  assert.equal(f.project.comInReal.value, "2026-11-20");
  assert.equal(f.created.length, 2);
  assert.equal(f.created[1].linkedUpdateHistory, f.created[0].primaryKey_);
  assert.equal(f.created[1].operational, "25%");
  assert.equal(f.linked[0], f.created[0]);
  assert.equal(f.linked[1], f.created[1]);
  assert.equal(f.previous.statusEndTime, f.created[1].statusStartTime);
  assert.equal(f.created[0].modificationTimestamp, f.created[1].statusStartTime);
});

test("leaving Functional Partial automatically clears the operational value", async () => {
  const f = fixture(); f.project.status = "Functional Partial"; f.project._Operationnal = "50%";
  await f.edit(["status"], { status: "Customer Usage" });
  assert.equal(f.project._Operationnal, undefined);
  assert.equal(f.created[0].operational, undefined);
});

test("percentage-only edits update history and the timeline", async () => {
  const f = fixture(); f.project.status = "Functional Partial"; f.project._Operationnal = "25%";
  await f.edit(["_Operationnal"], { operational: "75%" });
  assert.equal(f.project._Operationnal, "75%");
  assert.equal(f.created[1].operational, "75%");
});

test("100% is saved in association/history and cleared when leaving Functional Partial", async () => {
  const f = fixture();
  await f.edit(["status", "_Operationnal"], { status: "Functional Partial", operational: "100%" });
  assert.equal(f.project._Operationnal, "100%");
  assert.equal(f.created[0].operational, "100%");
  assert.equal(f.created[1].operational, "100%");
  await f.edit(["status"], { status: "Customer Usage" });
  assert.equal(f.project._Operationnal, undefined);
  assert.equal(f.created[2].operational, undefined);
  assert.equal(f.created[3].operational, undefined);
  assert.equal(f.created[0].operational, "100%");
});

test("combined edits are validated together and recorded in the same snapshots", async () => {
  const f = fixture();
  await f.edit(["status", "comInTheory", "comOutTheory"], {
    status: "Blocking point", comInTheory: date("2026-12-05"), comOutTheory: date("2026-12-07"),
  });
  assert.equal(f.created[0].comInTheory.value, "2026-12-05");
  assert.equal(f.created[1].comOutTheory.value, "2026-12-07");
  assert.equal(f.vehicle.status[1], "Blocking point");
});

test("unchanged retry creates no history or timestamp writes", async () => {
  const f = fixture();
  await f.edit(["comOutReal"], { comOutReal: date("2026-12-02") });
  const timestamp = f.project.modificationTimestamp;
  await f.edit(["comOutReal"], { comOutReal: date("2026-12-02") });
  assert.equal(f.created.length, 1);
  assert.equal(f.project.modificationTimestamp, timestamp);
});

test("invalid inputs reject before any writes", async () => {
  for (const [fields, values, message] of [
    [["comment"], {}, /supported/],
    [["status"], {}, /Select a project status/],
    [["status"], { status: "Invented status" }, /not allowed/],
    [["status"], { status: "Functional Partial" }, /25%/],
    [["status", "_Operationnal"], { status: "Functional Partial", operational: "25" }, /25%/],
    [["status", "_Operationnal"], { status: "Functional Partial", operational: "100" }, /100%/],
    [["status", "_Operationnal"], { status: "Functional Partial", operational: "125%" }, /100%/],
    [["comOutReal"], { comOutReal: date("2026-11-19") }, /on or after/],
    [["comOutReal"], { comOutReal: date("2026-12-04") }, /future/],
    [["comInTheory"], { comInTheory: date("2026-12-02") }, /on or after/],
  ]) {
    const f = fixture();
    await assert.rejects(f.edit(fields, values), message);
    assert.equal(f.created.length, 0);
    assert.equal(f.project.modificationTimestamp, undefined);
    assert.equal(f.project.status, "Customer Usage");
  }
});

test("mapping's exact casing is preserved while the percentage rule handles its case", async () => {
  const f = fixture(); f.db.statuses = [{ newStatus: "Functional partial" }];
  await assert.rejects(f.edit(["status"], { status: "Functional partial" }), /25%/);
  await f.edit(["status", "_Operationnal"], { status: "Functional partial", operational: "50%" });
  assert.equal(f.project.status, "Functional partial");
});

test("missing or ambiguous vehicle/project mappings reject without partial writes", async () => {
  for (const change of [
    f => { f.db.vehicles = []; },
    f => { f.db.vehicles.push({ ...f.vehicle }); },
    f => { f.vehicle.projectConcerned = ["Other"]; },
    f => { f.vehicle.projectConcerned = ["Project A", "Project A"]; },
  ]) {
    const f = fixture(); change(f);
    await assert.rejects(f.edit(["status"], { status: "Blocking point" }), /vehicle|project/i);
    assert.equal(f.project.status, "Customer Usage");
    assert.equal(f.created.length, 0);
  }
});

test("active projection is closed and the next scheduled transition bounds the new period", async () => {
  const f = fixture();
  f.previous.hitorizationSource = "Timeline_view Projection";
  const projection = { historyRecordId: f.previous.primaryKey_, endDate: date("2026-12-20") };
  const future = { projectPk: f.project.pk, hitorizationSource: "Timeline_view Projection",
    statusStartTime: time("2026-12-10T12:00:00Z") };
  f.db.projections.push(projection); f.db.histories.push(future);
  await f.edit(["status"], { status: "Blocking point" });
  assert.equal(projection.endDate.value, "2026-12-03");
  assert.equal(f.created[1].statusEndTime, future.statusStartTime);
  assert.equal(future.statusEndTime, undefined);
});

test("expired periods are left intact; missing active projection rejects before edits", async () => {
  const f = fixture(); f.previous.statusEndTime = time("2026-11-25T12:00:00Z");
  const end = f.previous.statusEndTime;
  await f.edit(["status"], { status: "Blocking point" });
  assert.equal(f.previous.statusEndTime, end);
  const broken = fixture(); broken.previous.hitorizationSource = "Timeline_view Projection";
  await assert.rejects(broken.edit(["status"], { status: "Blocking point" }), /unique linked projection/);
  assert.equal(broken.created.length, 0);
  assert.equal(broken.project.status, "Customer Usage");
});

test("comment-only save updates the shared vehicle and audit without a project/status transition", async () => {
  const f = fixture();
  const originalStatuses = f.vehicle.status;
  f.project.modificationTimestamp = time("2026-11-01T12:00:00Z");
  const originalTimestamp = f.project.modificationTimestamp;
  await f.edit(["historic"], { historic: "Original text\nAdded explanation." });
  assert.equal(f.vehicle.historic, "Original text\nAdded explanation.");
  assert.equal(f.project.historic, undefined);
  assert.equal(f.project.modificationTimestamp, originalTimestamp);
  assert.equal(f.vehicle.status, originalStatuses);
  assert.equal(f.previous.statusEndTime, undefined);
  assert.equal(f.created.length, 1);
  assert.equal(f.created[0].historic, f.vehicle.historic);
  assert.equal(f.created[0].hitorizationSource, "Commissioning_Update");
  assert.equal(f.created[0].statusStartTime, undefined);
  assert.equal(f.vehicle.location, "Keep location");
});

test("unlisted comment values never overwrite the vehicle during date/status saves", async () => {
  const f = fixture();
  await f.edit(["status", "comOutReal"], {
    status: "Blocking point", comOutReal: date("2026-12-02"), historic: "Ignore stale form text",
  });
  assert.equal(f.vehicle.historic, "Keep history");
  assert.equal(f.created[0].historic, "Keep history");
  assert.equal(f.created[1].historic, "Keep history");
});

test("comment can be explicitly cleared or saved as empty text; omission otherwise preserves it", async () => {
  for (const historic of [undefined, ""]) {
    const f = fixture();
    await f.edit(["historic"], { historic });
    assert.equal(f.vehicle.historic, historic);
    assert.equal(f.created[0].historic, historic);
    await f.edit(["comOutReal"], { comOutReal: date("2026-12-02") });
    assert.equal(f.vehicle.historic, historic);
  }
});

test("unchanged comment retries create no duplicate history, including from another project", async () => {
  const f = fixture();
  await f.edit(["historic"], { historic: "Shared comment" });
  const otherProject = { ...f.project, pk: "association-2", projectConecned: "Other" };
  await f.edit(["historic"], { historic: "Shared comment" }, otherProject);
  assert.equal(f.created.length, 1);
  assert.equal(f.created[0].projectPk, "association-1");
  assert.equal(f.vehicle.historic, "Shared comment");
});

test("comment-only edits remain independent of invalid legacy dates or projection mappings", async () => {
  const f = fixture();
  f.project.comOutReal = date("2026-11-19");
  f.project._Operationnal = "0%";
  f.previous.hitorizationSource = "Timeline_view Projection";
  await f.edit(["historic"], { historic: "Explain existing date issue" });
  assert.equal(f.vehicle.historic, "Explain existing date issue");
  assert.equal(f.project.comOutReal.value, "2026-11-19");
  assert.equal(f.project._Operationnal, "0%");
  assert.equal(f.previous.statusEndTime, undefined);
});

test("combined status/date/comment save snapshots the new shared comment in both history records", async () => {
  const f = fixture();
  await f.edit(["status", "comOutReal", "historic"], {
    status: "Blocking point", comOutReal: date("2026-12-02"), historic: "Reason for the change",
  });
  assert.equal(f.vehicle.historic, "Reason for the change");
  assert.equal(f.created.length, 2);
  assert.equal(f.created[0].historic, "Reason for the change");
  assert.equal(f.created[1].historic, "Reason for the change");
  assert.equal(f.vehicle.status[1], "Blocking point");
});

test("failed date or synchronization validation preserves a combined comment draft's saved value", async () => {
  for (const invalidate of [
    f => { f.project.comOutReal = date("2026-11-19"); },
    f => { f.vehicle.projectConcerned = []; },
    f => { f.previous.hitorizationSource = "Timeline_view Projection"; },
  ]) {
    const f = fixture(); invalidate(f);
    await assert.rejects(f.edit(["status", "historic"], {
      status: "Blocking point", historic: "Must not be saved on failure",
    }));
    assert.equal(f.vehicle.historic, "Keep history");
    assert.equal(f.project.status, "Customer Usage");
    assert.equal(f.created.length, 0);
  }
});

test("existing Action entry point forwards Commissioning mode dates/status/comment to the helper", async () => {
  const f = fixture();
  await f.legacy.VM_Status_of_Project_Projection(
    f.project, "Commissioning", undefined, undefined, undefined, undefined,
    "Blocking point", undefined, undefined, "actor", "Shared through legacy Histoic",
    undefined, undefined, undefined, undefined,
    ["status", "comOutReal", "historic"], undefined, undefined, undefined, date("2026-12-02"),
  );
  assert.equal(f.project.comOutReal.value, "2026-12-02");
  assert.equal(f.vehicle.status[1], "Blocking point");
  assert.equal(f.vehicle.historic, "Shared through legacy Histoic");
  assert.equal(f.created.length, 2);
  assert.equal(f.created[0].historic, f.vehicle.historic);
});

test("Commissioning mode rejects empty masks instead of falling through to legacy edits", async () => {
  const f = fixture();
  for (const fields of [undefined, []]) {
    await assert.rejects(f.legacy.VM_Status_of_Project_Projection(
      f.project, "Commissioning", undefined, undefined, undefined, undefined,
      "Blocking point", undefined, undefined, "actor", undefined,
      undefined, undefined, undefined, undefined, fields,
    ), /fields to update/);
  }
  assert.equal(f.project.status, "Customer Usage");
  assert.equal(f.created.length, 0);
});

test("legacy entry point permits comment-only editing without status or projection inputs", async () => {
  const f = fixture();
  await f.legacy.VM_Status_of_Project_Projection(
    f.project, "Commissioning", undefined, undefined, undefined, undefined,
    undefined, undefined, undefined, "actor", "Comment-only via existing Action",
    undefined, undefined, undefined, undefined, ["historic"],
  );
  assert.equal(f.vehicle.historic, "Comment-only via existing Action");
  assert.equal(f.project.status, "Customer Usage");
  assert.equal(f.created.length, 1);
  assert.equal(f.previous.statusEndTime, undefined);
});

test("newly optional legacy parameters remain mandatory inside their own workflow", async () => {
  const f = fixture();
  await assert.rejects(f.legacy.VM_Status_of_Project_Projection(f.project, "Current status"),
    /requires a status/);
  await assert.rejects(f.legacy.VM_Status_of_Project_Projection(f.project, "Time-projected status"),
    /requires its status, type, start and end/);
  assert.equal(f.created.length, 0);
});

test("extension preserves both original legacy branch bodies apart from required-input guards", () => {
  const original = readFileSync(new URL("./edit-function.md", import.meta.url), "utf8")
    .match(/```typescript\r?\n([\s\S]*?)\r?\n```/)[1].replace(/\r\n/g, "\n");
  const originalBranches = original.slice(original.indexOf('    if(Project_Projection === "Current status"){'));
  const extendedBranches = legacyExtension.replace(/\r\n/g, "\n")
    .slice(legacyExtension.replace(/\r\n/g, "\n").indexOf('    if(Project_Projection === "Current status"){'))
    .replace('\n      if (status === undefined) throw new UserFacingError("Current status requires a status value.");', "")
    .replace('\n        if (!Action_status || !Action_Type || !StartDate || !EndDate) {\n' +
      '          throw new UserFacingError("Projected status requires its status, type, start and end dates.");\n' +
      '        }', "");
  assert.equal(extendedBranches, originalBranches);
});
