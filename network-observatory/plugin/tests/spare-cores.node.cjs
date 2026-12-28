const test = require("node:test"),
  assert = require("node:assert/strict");
const fs = require("fs"),
  os = require("os"),
  path = require("path"),
  crypto = require("crypto");
const {
  placement,
  indexData,
  createReference,
  check,
  download,
} = require("../src/spare-cores.js");
const seed = require("../src/spare-cores.json");
test("Spare Cores sample integrity, equivalent names, unknown SKUs and separate workloads", () => {
  const db = indexData(check(seed));
  assert.equal(
    db.model("Intel(R) Xeon(R) Platinum 8488C CPU @ 2.40GHz").name,
    "Intel Xeon Platinum 8488C",
  );
  assert.equal(db.model("AMD EPYC 9R14P"), undefined);
  assert.equal(db.model("QEMU Virtual CPU"), undefined);
  assert.equal(db.compare({ single: { mid: 200 } }).gzip1, undefined);
  assert.equal(
    db.list("gzip1").find((r) => r.name === "aws/c7i.large").score,
    82.946,
  );
  assert.equal(
    db.list("div20").find((r) => r.name === "aws/c7i.large"),
    undefined,
  );
  assert.equal(
    db.list("geek6").find((r) => r.name === "aws/c7i.large").score,
    2019,
  );
  const all = [{ score: 5 }, { score: 3 }, { score: 3 }, { score: 2 }];
  assert.deepEqual(placement(all, 3), { ahead: 1, total: 4, top: 25 });
  assert.equal(placement(all, 1).top, 100);
  assert.equal(placement(all, 9).top, 1);
  assert.equal(placement(all, 0), undefined);
  assert.throws(() =>
    check({ ...seed, rows: seed.rows.slice(1).concat([seed.rows[1]]) }),
  );
});
test("Daily updates check the signed bot commit, pin the digest, persist, and fail closed", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "aster-sc-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const data = { ...seed, commit: "1".repeat(40) };
  const raw = JSON.stringify(data);
  const digest = crypto.createHash("sha256").update(raw).digest("hex");
  let hits = 0,
    valid = true,
    payload = raw;
  const ctx = {
    isMissingFile: (e) => e.code === "ENOENT",
    referenceFetch: async (url) => {
      hits++;
      if (url.startsWith("https://api.github.com/"))
        return {
          ok: true,
          text: async () =>
            JSON.stringify([
              {
                author: { login: "github-actions[bot]" },
                sha: "f".repeat(40),
                commit: {
                  message: "Spare Cores SHA256 " + digest,
                  verification: { verified: valid },
                },
              },
            ]),
        };
      assert.ok(url.includes("/" + "f".repeat(40) + "/spare-cores.json"));
      return { ok: true, text: async () => payload };
    },
  };
  const ref = createReference(dir, ctx);
  assert.equal(ref.info().commit, seed.commit);
  await Promise.all([ref.sync(), ref.sync()]);
  assert.equal(hits, 2);
  assert.equal(ref.info().commit, data.commit);
  const again = createReference(dir, ctx);
  assert.equal(again.info().commit, data.commit);
  await again.sync();
  assert.equal(hits, 2);
  assert.equal(await download(ctx.referenceFetch, digest), null);
  valid = false;
  await assert.rejects(download(ctx.referenceFetch), /签名/);
  valid = true;
  payload = raw + " ";
  await assert.rejects(download(ctx.referenceFetch), /SHA-256/);
  fs.writeFileSync(path.join(dir, "spare-cores-v1.json"), "broken");
  assert.equal(createReference(dir, ctx).info().commit, seed.commit);
});
