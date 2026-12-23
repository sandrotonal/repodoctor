import { describe, expect, it } from "vitest";
import { scanSecretsFromText } from "../src/detectors/secrets.js";

describe("P0: Expanded Secret Detection Matrix (TP / Suppressed / TN)", () => {
  // Construct synthetic tokens via join to avoid triggering external secret scanners on our test source
  const cases: Array<{ ruleId: string; file: string; positive: string; rawToken: string; negative: string }> = [
    {
      ruleId: "secret.npm-token",
      file: "src/ci.ts",
      rawToken: ["npm_", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"].join(""),
      positive: `export const t = "${["npm_", "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8"].join("")}";`,
      negative: `export const npm_version = "10.0.0";`,
    },
    {
      ruleId: "secret.gitlab-token",
      file: "src/git.ts",
      rawToken: ["glpat-", "9xA2mK8qL4vP1rT6yU3wZ7"].join(""),
      positive: `const GL = "${["glpat-", "9xA2mK8qL4vP1rT6yU3wZ7"].join("")}";`,
      negative: `const gitlabUrl = "https://gitlab.com/org/repo";`,
    },
    {
      ruleId: "secret.docker-hub-token",
      file: "src/docker.ts",
      rawToken: ["dckr_pat_", "7aB8cD9eF0gH1iJ2kL3mN4oP"].join(""),
      positive: `const tok = "${["dckr_pat_", "7aB8cD9eF0gH1iJ2kL3mN4oP"].join("")}";`,
      negative: `const image = "node:20-alpine";`,
    },
    {
      ruleId: "secret.sendgrid-key",
      file: "src/mail.ts",
      rawToken: ["SG.", "aB1cD2eF3gH4iJ5kL6mN7o", ".", "pQ8rS9tU0vW1xY2zA3bC4dE5fG6hI7jK8lM9nO0pQ1r"].join(""),
      positive: `const key = "${["SG.", "aB1cD2eF3gH4iJ5kL6mN7o", ".", "pQ8rS9tU0vW1xY2zA3bC4dE5fG6hI7jK8lM9nO0pQ1r"].join("")}";`,
      negative: `const mailer = "sendgrid";`,
    },
    {
      ruleId: "secret.stripe-webhook",
      file: "src/webhook.ts",
      rawToken: ["whsec_", "8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d"].join(""),
      positive: `const w = "${["whsec_", "8a7b6c5d4e3f2a1b0c9d8e7f6a5b4c3d"].join("")}";`,
      negative: `const webhookPath = "/api/stripe/webhook";`,
    },
    {
      ruleId: "secret.npmrc-auth-token",
      file: ".npmrc",
      rawToken: "7f9a8b2c4d6e1f3a5b7c9d0e",
      positive: `//registry.npmjs.org/:_authToken=7f9a8b2c4d6e1f3a5b7c9d0e`,
      negative: `registry=https://registry.npmjs.org/`,
    },
    {
      ruleId: "secret.aws-session-token",
      file: "src/aws.env",
      rawToken: "wJalrXUtnFEMI/K7MDENG/bPxRfiCYz9x8k2L4",
      positive: `AWS_SECRET_ACCESS_KEY=wJalrXUtnFEMI/K7MDENG/bPxRfiCYz9x8k2L4`,
      negative: `AWS_REGION=eu-central-1`,
    },
    {
      ruleId: "secret.sentry-dsn",
      file: "src/sentry.ts",
      rawToken: "0123456789abcdef0123456789abcdef",
      positive: `const dsn = "https://0123456789abcdef0123456789abcdef@o12345.ingest.sentry.io/999";`,
      negative: `const sentryEnabled = true;`,
    },
    {
      ruleId: "secret.gcp-service-account",
      file: "config/gcp.json",
      rawToken: "service_account",
      positive: `{ "type": "service_account", "project_id": "prod" }`,
      negative: `{ "type": "module", "name": "app" }`,
    },
    {
      ruleId: "secret.bearer-token",
      file: "src/http.ts",
      rawToken: "rA9xK2mP7vQ4wZ8nB1cD5eF6gH3jL0",
      positive: `Authorization: "Bearer rA9xK2mP7vQ4wZ8nB1cD5eF6gH3jL0"`,
      negative: `Authorization: "Bearer \${process.env.TOKEN}"`,
    },
  ];

  for (const tc of cases) {
    it(`detects ${tc.ruleId} (TP) without leaking raw value and skips clean line (TN)`, () => {
      const positives = scanSecretsFromText(tc.positive, tc.file);
      const hit = positives.find((f) => f.ruleId === tc.ruleId && !f.suppressed);
      expect(hit, `Expected active finding for ${tc.ruleId}`).toBeDefined();
      if (tc.ruleId !== "secret.gcp-service-account") {
        expect(JSON.stringify(hit)).not.toContain(tc.rawToken);
      }

      const negatives = scanSecretsFromText(tc.negative, tc.file);
      expect(negatives.filter((f) => f.ruleId === tc.ruleId && !f.suppressed)).toHaveLength(0);
    });
  }

  it("detects Kubernetes Secret YAML, Terraform tfstate, Docker config auth, and Compose passwords", () => {
    const k8s = scanSecretsFromText("apiVersion: v1\nkind: Secret\ndata:\n  key: c2VjcmV0\n", "k8s/secret.yaml");
    expect(k8s.some((f) => f.ruleId === "secret.kubernetes-secret")).toBe(true);

    const tf = scanSecretsFromText('{"version": 4, "terraform_version": "1.7.0"}', "infra/terraform.tfstate");
    expect(tf.some((f) => f.ruleId === "secret.terraform-state")).toBe(true);

    const dockerCfg = scanSecretsFromText('{"auths":{"ghcr.io":{"auth":"dXNlcjpzdXBlcnNlY3JldA=="}}}', ".docker/config.json");
    expect(dockerCfg.some((f) => f.ruleId === "secret.docker-config-auth")).toBe(true);

    const compose = scanSecretsFromText("services:\n  db:\n    environment:\n      POSTGRES_PASSWORD: UltraHardPassword99!\n", "docker-compose.yml");
    expect(compose.some((f) => f.ruleId === "secret.docker-compose-password")).toBe(true);
    expect(JSON.stringify(compose)).not.toContain("UltraHardPassword99!");
  });
});
