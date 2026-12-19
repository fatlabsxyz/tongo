import { describe, expect, it } from "vitest";
import { GENERATOR as g } from "../../src/constants";
import { proveAudit, verifyAudit } from "../../src/provers/audit";
import { createCipherBalance } from "../../src/utils";
import { GeneralPrefixData, projectivePointToStarkPoint } from "../../src/types";
import { Account } from "../../src/account/account";

const private_key = 290820943832n;
const public_key = g.multiply(private_key);
const auditor_private_key = 109283109831n;
const auditor_public_key = g.multiply(auditor_private_key);
const initial_balance = 300n;
const prefix_data: GeneralPrefixData = {
    chain_id: 1111n,
    tongo_address: 22222n.toString(10),
    sender_address: 33333n.toString(10),
};

function prove() {
    const cipher = createCipherBalance(public_key, initial_balance, 89327498324n);
    return proveAudit(private_key, initial_balance, cipher, auditor_public_key, prefix_data);
}

describe("audit", () => {
    it("verifies an honest proof", () => {
        const { inputs, proof } = prove();
        expect(verifyAudit(inputs, proof)).toBe(true);
    });

    it("rejects a proof bound to other public inputs", () => {
        const { inputs, proof } = prove();
        const other = { ...inputs, prefix_data: { ...prefix_data, sender_address: 44444n.toString(10) } };
        expect(verifyAudit(other, proof)).toBe(false);
    });

    it("rejects a tampered response", () => {
        const { inputs, proof } = prove();
        expect(verifyAudit(inputs, { ...proof, sb: proof.sb + 1n })).toBe(false);
    });
});

describe("verifyExPost", () => {
    const offline = "http://127.0.0.1:1";
    const receiver = new Account(auditor_private_key, "0x1", offline);

    it("returns the amount to the account the ex-post was made for", () => {
        expect(receiver.verifyExPost(prove())).toBe(initial_balance);
    });

    it("refuses an ex-post made for another account", () => {
        const stranger = new Account(5555n, "0x1", offline);
        expect(() => stranger.verifyExPost(prove())).toThrow("does not belong");
    });

    it("refuses an ex-post whose proof does not verify", () => {
        const { inputs, proof } = prove();
        expect(() => receiver.verifyExPost({ inputs, proof: { ...proof, sb: proof.sb + 1n } })).toThrow(
            "does not verify",
        );
    });

    it("compares keys by value, not by reference", () => {
        const expost = prove();
        expost.inputs.auditorPubKey = projectivePointToStarkPoint(auditor_public_key);
        expect(receiver.verifyExPost(expost)).toBe(initial_balance);
    });
});
