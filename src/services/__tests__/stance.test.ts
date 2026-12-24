import { describe, expect, it } from "vitest";
import sample from "../../../network-observatory/plugin/tests/fixtures/stance.json";
import { diagnosticNodesSchema } from "../homeDiagnostics";
import { stanceSchema } from "../stance";
import { stanceRisk, stanceTone } from "../stancePresentation";

describe("Stance IP capability", () => {
  it("keeps JSON and terminal-only fields in their own module and address family", () => {
    const at = "2026-12-24T00:00:00Z";
    const result = diagnosticNodesSchema.parse({ node: {
      "ip-quality": { "4": { at, state: "ok", stance: sample.ip } },
      "media-unlock": { "6": { at, state: "partial", stance: sample.media } },
    } }).node;
    expect(result["ip-quality"]?.["4"]?.stance).toEqual(sample.ip);
    expect(result["media-unlock"]?.["6"]?.stance).toEqual(sample.media);
    expect(result["media-unlock"]?.["4"]).toBeUndefined();
    expect(stanceSchema.safeParse({ ...sample.ip, factors: { region: ["US"] } }).success).toBe(false);
    expect(stanceSchema.safeParse({ ...sample.media, ai: { Claude: {status:"reachable"} } }).success).toBe(false);
  });

  it("preserves per-provider score boundaries, a missing score, and zero", () => {
    expect(stanceRisk("IPQuery", 0).label).toBe("极低风险");
    expect(stanceRisk("IPQuery", 1).label).toBe("低风险");
    expect(stanceRisk("IPForAI", 10).label).toBe("极低风险");
    expect(stanceRisk("IPForAI", 50).tone).toBe("warn");
    expect(stanceRisk("IPForAI", 51).tone).toBe("bad");
    expect(stanceRisk("Scamalytics", 55).tone).toBe("warn");
    expect(stanceRisk("IPPure", 55).tone).toBe("bad");
    expect(stanceRisk("IPPure").tone).toBe("neutral");
    expect(stanceTone("captcha")).toBe("warn");
    expect(stanceTone("yes")).toBe("good");
    expect(stanceTone("cn")).toBe("bad");
  });
});
