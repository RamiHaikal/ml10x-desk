import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as store from "./preset-revision-store.ts";
import { installFetch, jsonResponse } from "./testing/fake-dom.ts";

const connection = { from: 4, to: 5, engaged: true };

describe("preset revision store", () => {
  it("loads revisions for one preset", async () => {
    const stub = installFetch(() =>
      jsonResponse({ revisions: [{ id: 1, savedAt: 5, name: "Clean", connections: [connection] }] }),
    );
    try {
      const rows = await store.loadPresetRevisions(0, 1);
      assert.equal(rows?.length, 1);
      assert.equal(rows?.[0].name, "Clean");
      assert.equal(stub.calls[0]?.url, "/api/revisions?bank=0&preset=1");
    } finally {
      stub.restore();
    }
  });

  it("returns null when the read is rejected", async () => {
    const stub = installFetch(() => jsonResponse({}, 500));
    try {
      assert.equal(await store.loadPresetRevisions(0, 1), null);
    } finally {
      stub.restore();
    }
  });

  it("returns null when the read throws", async () => {
    const stub = installFetch(() => {
      throw new Error("offline");
    });
    try {
      assert.equal(await store.loadPresetRevisions(0, 1), null);
    } finally {
      stub.restore();
    }
  });

  it("archives a replaced wiring", async () => {
    const stub = installFetch(() => jsonResponse({ revisions: [] }));
    try {
      assert.equal(await store.archivePresetRevision(1, 2, [connection], "Clean"), true);
      assert.equal(stub.calls[0]?.url, "/api/revisions");
      assert.equal(stub.calls[0]?.init?.method, "POST");
      const body = JSON.parse(String(stub.calls[0]?.init?.body)) as { bank: number; name: string };
      assert.equal(body.bank, 1);
      assert.equal(body.name, "Clean");
    } finally {
      stub.restore();
    }
  });

  it("reports a failed archive without throwing", async () => {
    const rejected = installFetch(() => jsonResponse({}, 500));
    try {
      assert.equal(await store.archivePresetRevision(1, 2, [], ""), false);
    } finally {
      rejected.restore();
    }
    const thrown = installFetch(() => {
      throw new Error("offline");
    });
    try {
      assert.equal(await store.archivePresetRevision(1, 2, [], ""), false);
    } finally {
      thrown.restore();
    }
  });
});
