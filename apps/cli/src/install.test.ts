import { describe, it, expect, beforeEach, afterEach } from "vitest";
import os from "node:os";
import path from "node:path";
import fs from "node:fs/promises";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";
import { mergeYamlMcpServer } from "./install.js";

// Test helpers — the production code uses Document API to preserve
// formatting, but tests only need to verify the resulting *structure*
// (and write inputs in a hand-readable way), so the plain parse/stringify
// API is fine here.
const yaml = { load: parseYaml, dump: stringifyYaml };

describe("mergeYamlMcpServer", () => {
  let tmpDir: string;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "imprint-test-"));
  });

  afterEach(async () => {
    await fs.rm(tmpDir, { recursive: true, force: true });
  });

  it("creates file and mcp_servers section when file does not exist", async () => {
    const filePath = path.join(tmpDir, "nested", "config.yaml");
    await mergeYamlMcpServer(filePath, "imprint", {
      url: "https://example.test/mcp",
      headers: { Authorization: "Bearer imp_abc" },
    });

    const raw = await fs.readFile(filePath, "utf8");
    const parsed = yaml.load(raw) as Record<string, unknown>;
    expect(parsed).toEqual({
      mcp_servers: {
        imprint: {
          url: "https://example.test/mcp",
          headers: { Authorization: "Bearer imp_abc" },
        },
      },
    });
  });

  it("adds mcp_servers to existing YAML without it, preserving siblings", async () => {
    const filePath = path.join(tmpDir, "config.yaml");
    await fs.writeFile(
      filePath,
      yaml.dump({
        model: "minimax-text-01",
        provider: { name: "minimax", base_url: "https://api.minimax.test" },
      }),
    );

    await mergeYamlMcpServer(filePath, "imprint", {
      url: "https://example.test/mcp",
      headers: { Authorization: "Bearer imp_abc" },
    });

    const raw = await fs.readFile(filePath, "utf8");
    const parsed = yaml.load(raw) as Record<string, unknown>;
    expect(parsed.model).toBe("minimax-text-01");
    expect(parsed.provider).toEqual({
      name: "minimax",
      base_url: "https://api.minimax.test",
    });
    expect(parsed.mcp_servers).toEqual({
      imprint: {
        url: "https://example.test/mcp",
        headers: { Authorization: "Bearer imp_abc" },
      },
    });
  });

  it("overwrites existing imprint entry, preserves other mcp_servers entries", async () => {
    const filePath = path.join(tmpDir, "config.yaml");
    await fs.writeFile(
      filePath,
      yaml.dump({
        mcp_servers: {
          imprint: {
            url: "https://stale.test/mcp",
            headers: { Authorization: "Bearer imp_OLD" },
          },
          someOtherServer: { url: "https://other.test/mcp" },
        },
      }),
    );

    await mergeYamlMcpServer(filePath, "imprint", {
      url: "https://example.test/mcp",
      headers: { Authorization: "Bearer imp_NEW" },
    });

    const raw = await fs.readFile(filePath, "utf8");
    const parsed = yaml.load(raw) as {
      mcp_servers: Record<string, unknown>;
    };
    expect(parsed.mcp_servers.imprint).toEqual({
      url: "https://example.test/mcp",
      headers: { Authorization: "Bearer imp_NEW" },
    });
    expect(parsed.mcp_servers.someOtherServer).toEqual({
      url: "https://other.test/mcp",
    });
  });

  it("treats an empty file as empty config", async () => {
    const filePath = path.join(tmpDir, "config.yaml");
    await fs.writeFile(filePath, "");

    await mergeYamlMcpServer(filePath, "imprint", {
      url: "https://example.test/mcp",
      headers: { Authorization: "Bearer imp_abc" },
    });

    const raw = await fs.readFile(filePath, "utf8");
    const parsed = yaml.load(raw) as Record<string, unknown>;
    expect(parsed).toEqual({
      mcp_servers: {
        imprint: {
          url: "https://example.test/mcp",
          headers: { Authorization: "Bearer imp_abc" },
        },
      },
    });
  });

  it("throws when target file is a YAML array, not an object", async () => {
    const filePath = path.join(tmpDir, "config.yaml");
    await fs.writeFile(filePath, yaml.dump(["one", "two"]));

    await expect(
      mergeYamlMcpServer(filePath, "imprint", { url: "x" }),
    ).rejects.toThrow(/not a YAML object/);
  });

  it("is idempotent — running twice produces the same content", async () => {
    const filePath = path.join(tmpDir, "config.yaml");
    const entry = {
      url: "https://example.test/mcp",
      headers: { Authorization: "Bearer imp_abc" },
    };

    await mergeYamlMcpServer(filePath, "imprint", entry);
    const first = await fs.readFile(filePath, "utf8");
    await mergeYamlMcpServer(filePath, "imprint", entry);
    const second = await fs.readFile(filePath, "utf8");

    expect(second).toBe(first);
  });
});
