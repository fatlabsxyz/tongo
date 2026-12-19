import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { hash, num, RpcProvider } from "starknet";
import { describe, expect, it } from "vitest";
import { vaultAbi } from "../../src/abi/vault.abi";
import { OperationType } from "../../src/operations/operation";
import { Vault } from "../../src/vault/vault";

interface AbiItem {
    type: string;
    name: string;
    items?: readonly { name: string }[];
}

interface CallRequest {
    contractAddress: string;
    entrypoint: string;
    calldata: string[];
}

// Raw get_vault_config response of the Sepolia USDC vault
// 0x006294b040c8fe3f03acf47c9d90550e43e2578039e2966da7855342a28ec222, read on chain.
const VAULT = "0x6294b040c8fe3f03acf47c9d90550e43e2578039e2966da7855342a28ec222";
const TONGO_CLASS = "0x72cc21166e735167d519cf80b83ecb04609ff3ebf0c0accb5d1762cf191471e";
const ERC20 = "0x53b40a647cedfca6ca84f542a0fe36736031905a9639a7f19a3c1e66bfd5080";
const vaultConfigResponse = (rateLow: string, rateHigh: string) => [
    VAULT,
    TONGO_CLASS,
    ERC20,
    rateLow,
    rateHigh,
    "0x20",
];

// A provider that answers get_vault_config with `response` and records every call, so the
// test goes through starknet.js encoding/decoding without a node.
function stubVault(response: string[]) {
    const calls: CallRequest[] = [];
    const provider = new RpcProvider({ nodeUrl: "http://127.0.0.1:0" });
    provider.callContract = async (call: CallRequest) => {
        calls.push(call);
        const known = [hash.getSelectorFromName("get_vault_config"), "get_vault_config"];
        if (!known.includes(call.entrypoint)) {
            throw new Error(`unexpected entrypoint ${call.entrypoint}`);
        }
        return response;
    };
    return { vault: new Vault(VAULT, provider), calls };
}

describe("[vault] entrypoints", () => {
    it("only calls functions that exist in vaultAbi", () => {
        const src = readFileSync(
            fileURLToPath(new URL("../../src/vault/vault.ts", import.meta.url)),
            "utf8",
        );
        const called = [...src.matchAll(/this\.contract\.([a-zA-Z0-9_]+)\(/g)].map((m) => m[1]);
        const abiFns = new Set<string>();
        for (const item of vaultAbi as readonly AbiItem[]) {
            if (item.type === "function") abiFns.add(item.name);
            if (item.type === "interface") for (const f of item.items ?? []) abiFns.add(f.name);
        }
        expect(called).toContain("get_vault_config");
        expect(called.filter((fn) => !abiFns.has(fn))).toEqual([]);
    });
});

describe("[vault] vaultConfig", () => {
    it("calls get_vault_config on the vault and decodes the struct", async () => {
        const { vault, calls } = stubVault(vaultConfigResponse("0x3e8", "0x0"));
        const config = await vault.vaultConfig();

        expect(calls).toHaveLength(1);
        expect(num.toHex(calls[0].contractAddress)).toBe(VAULT);
        expect(config).toEqual({
            vault_address: VAULT,
            tongo_class_hash: TONGO_CLASS,
            ERC20,
            rate: 1000n,
            bit_size: 32,
        });
    });

    it("decodes a rate that uses the high half of the u256", async () => {
        const { vault } = stubVault(vaultConfigResponse("0x1", "0x2"));
        const { rate } = await vault.vaultConfig();
        expect(rate).toBe((2n << 128n) + 1n);
    });
});

describe("[vault] deployTongo", () => {
    it("builds a deploy operation from the vault config", async () => {
        const { vault, calls } = stubVault(vaultConfigResponse("0x3e8", "0x0"));
        const op = await vault.deployTongo({ owner: "0x123", tag: "0x7", auditor: undefined });

        expect(calls).toHaveLength(1);
        expect(op.type).toBe(OperationType.Deploy);
        const [call] = op.toCalldata();
        expect(num.toHex(call.contractAddress)).toBe(VAULT);
        expect(call.entrypoint).toBe("deploy_tongo");
        expect(num.toHex(op.targetAddress)).not.toBe("0x0");
    });
});

describe("[vault] deployTongo against a real Sepolia deployment", () => {
    // Ledger deployed on Starknet Sepolia through the STRK vault, tx
    // 0x1465938f2290192b5f9091515ad257c7fa6599f50ab6569031004d3a3a58b8c.
    // Inputs and the resulting address are read from that tx's calldata and TongoDeployed event.
    const STRK_VAULT = "0x4cbd391c4c32e4db7898489c6e5340a1b6e7667838f668a178a9c353215420d";
    const STRK = "0x4718f5a0fc34cc1af16a1cdee98ffb20c31f5cd61d6ab07201858f4287c938d";
    const DEPLOYED = "0x3f59bf2de13256f5a1026e09911766474f480e74ffc461dc9240cd1baa78288";

    it("predicts the address the vault deployed", async () => {
        const provider = new RpcProvider({ nodeUrl: "http://127.0.0.1:0" });
        provider.callContract = async () => [
            STRK_VAULT,
            TONGO_CLASS,
            STRK,
            "0x2386f26fc10000",
            "0x0",
            "0x20",
        ];
        const vault = new Vault(STRK_VAULT, provider);

        const op = await vault.deployTongo({
            owner: "0xf40a87cdb2d89d0a71208d8ad86182caf0446b635ea36c396aefd344476c7b",
            tag: "0x70706d78756967753930",
            auditor: {
                x: "0xf3f0c6d61c184770cc80d77bc10c7e55c3f046d8cde4795d35041f8fa1e605",
                y: "0x47a1f99922e86b20c7bf327d988a22e604a51acbc6667007d21df6359e22474",
            },
        });

        expect(num.toHex(op.targetAddress)).toBe(DEPLOYED);
    });
});
