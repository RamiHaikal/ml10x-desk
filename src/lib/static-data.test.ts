import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { GENERIC_PHOTOS } from "./generic-photos.ts";
import { cn } from "./utils.ts";

describe("static data", () => {
  it("lists unique generic photos with local images", () => {
    assert.equal(GENERIC_PHOTOS.length, 2);
    assert.equal(new Set(GENERIC_PHOTOS.map((photo) => photo.id)).size, GENERIC_PHOTOS.length);
    for (const photo of GENERIC_PHOTOS) {
      assert.ok(photo.id.startsWith("generic:"));
      assert.ok(photo.name.length > 0);
      assert.match(photo.image, /^\/generics\/[a-z-]+\.jpg$/);
    }
  });

  it("merges class names through the shared helper", () => {
    assert.equal(cn("px-2", "py-1"), "px-2 py-1");
    assert.equal(cn("px-2", false && "hidden"), "px-2");
    assert.equal(cn("px-2", null, undefined, "py-1"), "px-2 py-1");
  });
});
