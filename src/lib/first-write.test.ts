import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  FIRST_WRITE_KEY,
  acknowledgeFirstWrite,
  firstWriteAcknowledged,
  sectionFromEvent,
} from "./first-write.ts";

function memoryStorage(initial: Record<string, string> = {}) {
  const values = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
    values,
  };
}

describe("first write", () => {
  it("asks until the question is answered", () => {
    const storage = memoryStorage();
    assert.equal(firstWriteAcknowledged(storage), false);
    acknowledgeFirstWrite(storage);
    assert.equal(storage.values.get(FIRST_WRITE_KEY), "1");
    assert.equal(firstWriteAcknowledged(storage), true);
  });

  it("asks when there is no storage or it fails", () => {
    assert.equal(firstWriteAcknowledged(null), false);
    assert.equal(firstWriteAcknowledged(undefined), false);
    const broken = {
      getItem: () => {
        throw new Error("blocked");
      },
      setItem: () => {
        throw new Error("full");
      },
    };
    assert.equal(firstWriteAcknowledged(broken), false);
    assert.doesNotThrow(() => acknowledgeFirstWrite(broken));
    assert.doesNotThrow(() => acknowledgeFirstWrite(null));
  });

  it("ignores any other stored value", () => {
    assert.equal(firstWriteAcknowledged(memoryStorage({ [FIRST_WRITE_KEY]: "yes" })), false);
  });

  it("reads the section from an open-section event", () => {
    const event = (detail: unknown) => ({ detail }) as unknown as Event;
    assert.equal(sectionFromEvent(event("app")), "app");
    assert.equal(sectionFromEvent(event("")), null);
    assert.equal(sectionFromEvent(event(4)), null);
    assert.equal(sectionFromEvent(event(undefined)), null);
  });
});
