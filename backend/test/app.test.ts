import assert from "node:assert/strict";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import app from "../src/app.js";
import { parseEmployeeIdFilter } from "../src/modules/attendance/attendance.routes.js";
import {
  calculateLateMinutes,
  calculateOvertimeMinutes,
  selectScheduledShift,
} from "../src/modules/attendance/attendance.service.js";

const frontendIndexPath = resolve(
  dirname(fileURLToPath(import.meta.url)),
  "../../frontend/dist/index.html",
);

test("attendance weekly filter accepts all employees or a specific employee id", () => {
  assert.equal(parseEmployeeIdFilter("all"), null);
  assert.equal(parseEmployeeIdFilter(undefined), null);
  assert.equal(parseEmployeeIdFilter("42"), 42);
  assert.throws(() => parseEmployeeIdFilter("invalid"), /El empleado consultado no es válido/);
});

test("late minutes include only minutes beyond the configured grace period", () => {
  const scheduled = new Date("2026-12-20T14:00:00Z");
  assert.equal(calculateLateMinutes(new Date("2026-12-20T14:09:59Z"), scheduled, 10), 0);
  assert.equal(calculateLateMinutes(new Date("2026-12-20T14:10:00Z"), scheduled, 10), 0);
  assert.equal(calculateLateMinutes(new Date("2026-12-20T14:20:00Z"), scheduled, 10), 10);
  assert.equal(
    calculateLateMinutes(
      new Date("2026-12-20T16:14:47Z"),
      new Date("2026-12-20T07:00:00Z"),
      10,
    ),
    544,
  );
  assert.equal(
    calculateLateMinutes(
      new Date("2026-12-20T16:14:47Z"),
      new Date("2026-12-20T08:00:00Z"),
      10,
    ),
    484,
  );
});

test("automatically selects the active shift, next shift, or most recent shift", () => {
  const shifts = [
    {
      branch: "Sucursal A",
      startAt: new Date("2026-12-20T08:00:00Z"),
      endAt: new Date("2026-12-20T10:00:00Z"),
    },
    {
      branch: "Sucursal B",
      startAt: new Date("2026-12-20T11:00:00Z"),
      endAt: new Date("2026-12-20T13:00:00Z"),
    },
  ];

  assert.equal(selectScheduledShift(shifts, new Date("2026-12-20T09:50:00Z"))?.branch, "Sucursal A");
  assert.equal(selectScheduledShift(shifts, new Date("2026-12-20T10:15:00Z"))?.branch, "Sucursal B");
  assert.equal(selectScheduledShift(shifts, new Date("2026-12-20T14:00:00Z"))?.branch, "Sucursal B");
});

test("overtime includes only time after the scheduled end", () => {
  assert.equal(
    calculateOvertimeMinutes("2026-12-20 14:42:00", "2026-12-20 16:00:00"),
    0,
  );
  assert.equal(
    calculateOvertimeMinutes("2026-12-20 16:26:00", "2026-12-20 14:40:00"),
    106,
  );
  assert.equal(
    calculateOvertimeMinutes(null, "2026-12-20 16:00:00"),
    null,
  );
});

test("root and frontend routes serve the built React index", async (t) => {
  if (!existsSync(frontendIndexPath)) {
    t.skip("Build the frontend before running this integration test.");
    return;
  }

  const builtIndex = (await readFile(frontendIndexPath, "utf8")).replace(/^\uFEFF/, "");
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();

  assert.ok(address && typeof address !== "string");

  try {
    for (const route of ["/", "/login"]) {
      const response = await fetch(`http://127.0.0.1:${address.port}${route}`);
      const html = await response.text();
      assert.equal(response.status, 200);
      assert.equal(html, builtIndex);
      assert.doesNotMatch(html, /Ruta de API no encontrada|Cannot GET/);
    }
  } finally {
    server.close();
    await once(server, "close");
  }
});

test("known API health route remains available", async () => {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();

  assert.ok(address && typeof address !== "string");

  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/health`);
    assert.equal(response.status, 200);
    assert.match(
      response.headers.get("content-security-policy") ?? "",
      /img-src[^;]*https:\/\/\*\.tile\.openstreetmap\.org/,
    );
    assert.match(
      response.headers.get("content-security-policy") ?? "",
      /connect-src[^;]*https:\/\/nominatim\.openstreetmap\.org/,
    );
    assert.deepEqual(await response.json().then((body: { status: string }) => body.status), "ok");
  } finally {
    server.close();
    await once(server, "close");
  }
});

test("unknown API routes return a JSON 404 instead of frontend HTML", async () => {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();

  assert.ok(address && typeof address !== "string");

  try {
    const response = await fetch(`http://127.0.0.1:${address.port}/api/v1/not-a-route`);
    assert.equal(response.status, 404);
    assert.match(response.headers.get("content-type") ?? "", /application\/json/);
    assert.deepEqual(await response.json(), { message: "Ruta de API no encontrada." });
  } finally {
    server.close();
    await once(server, "close");
  }
});

test("attendance check-out route is registered and requires authentication", async () => {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();

  assert.ok(address && typeof address !== "string");

  try {
    const response = await fetch(
      `http://127.0.0.1:${address.port}/api/v1/attendance/check-out`,
      { method: "POST" },
    );
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { message: "Inicia sesión para continuar." });
  } finally {
    server.close();
    await once(server, "close");
  }
});

test("attendance consultation and evidence routes require authentication", async () => {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();

  assert.ok(address && typeof address !== "string");

  try {
    const routes = [
      "/api/v1/attendance/records",
      "/api/v1/attendance/manager/records",
      "/api/v1/attendance/consultations/weekly?weekStart=2026-12-14",
      "/api/v1/attendance/consultations/export?view=weekly&weekStart=2026-12-14",
      "/api/v1/attendance/consultations/history?employeeId=1",
      "/api/v1/attendance/eligible-branches",
      "/api/v1/attendance/records/1/photo",
      "/api/v1/attendance/records/1/audit",
    ];
    for (const route of routes) {
      const response = await fetch(`http://127.0.0.1:${address.port}${route}`);
      assert.equal(response.status, 401);
      assert.deepEqual(await response.json(), { message: "Inicia sesión para continuar." });
    }
  } finally {
    server.close();
    await once(server, "close");
  }
});

test("attendance corrections require authentication", async () => {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();

  assert.ok(address && typeof address !== "string");
  try {
    const response = await fetch(
      `http://127.0.0.1:${address.port}/api/v1/attendance/records/1/correction`,
      { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reason: "Ajuste autorizado" }) },
    );
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { message: "Inicia sesión para continuar." });
  } finally {
    server.close();
    await once(server, "close");
  }
});

test("kiosk attendance route exists and requires a live photo", async () => {
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();

  assert.ok(address && typeof address !== "string");
  try {
    const response = await fetch(
      `http://127.0.0.1:${address.port}/api/v1/attendance/kiosk/check-in`,
      { method: "POST" },
    );
    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), {
      message: "La fotografía en vivo es obligatoria y debe ser JPEG o PNG (máx. 5 MB).",
    });
  } finally {
    server.close();
    await once(server, "close");
  }
});
