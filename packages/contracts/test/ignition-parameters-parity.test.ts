import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { getAddress, isAddress, isHex } from "viem";
import {
  settlementRouterModule,
  settlementRouterParameters,
} from "../scripts/deployment/settlement-router-parameters.js";
import channelProfileManifest from "../scripts/deployment/upgrade-manifests/channel-profile.js";
import { deployments } from "../src/deployments.js";

const PARAMS_DIR = "ignition/parameters";
const MODULES_DIR = "ignition/modules";
const ABI_DIR = "src/abi-data";

const PRODUCTION_NETWORKS = ["base", "baseSepolia", "forkBaseSepolia"] as const;
const ROUTER_KEY = "ChannelApiSettlementRouter";
const LOCAL_ROUTER_KEY = "ChannelApiSettlementRouterLocal";

const PRODUCTION_ROUTER_FIELDS = ["owner", "usdc", "weth", "swapRouter", "swapPathHash"] as const;
const LOCAL_ROUTER_FIELDS = ["owner", "swapPathHash"] as const;

type RouterParameters = Record<string, string>;

function loadParams(network: string): Record<string, any> {
  return JSON.parse(readFileSync(join(PARAMS_DIR, `${network}.json`), "utf-8"));
}

function isHex32(value: unknown): value is `0x${string}` {
  return typeof value === "string" && isHex(value) && value.length === 66;
}

describe("Ignition Parameters Parity (Channel API Settlement Router)", () => {
  describe("Production-network parameter files", () => {
    for (const network of PRODUCTION_NETWORKS) {
      it(`${network}.json declares ${ROUTER_KEY} with the canonical field set`, () => {
        const params = loadParams(network);
        assert.ok(params[ROUTER_KEY], `${network}.json must declare ${ROUTER_KEY}`);
        assert.equal(
          params[LOCAL_ROUTER_KEY],
          undefined,
          `${network}.json must NOT declare ${LOCAL_ROUTER_KEY} (production networks use ${ROUTER_KEY})`,
        );

        const actualKeys = Object.keys(params[ROUTER_KEY]).sort();
        const expectedKeys = [...PRODUCTION_ROUTER_FIELDS].sort();
        assert.deepEqual(
          actualKeys,
          expectedKeys,
          `${network}.json ${ROUTER_KEY} key set drifted from the production module — keep them in lockstep`,
        );
      });

      it(`${network}.json router params are EIP-55 checksummed addresses + 32-byte swapPathHash`, () => {
        const cfg = loadParams(network)[ROUTER_KEY] as RouterParameters;
        for (const field of ["owner", "usdc", "weth", "swapRouter"] as const) {
          const value = cfg[field];
          assert.ok(isAddress(value), `${network}.${field} must be a valid address (got "${value}")`);
          assert.equal(value, getAddress(value), `${network}.${field} must be EIP-55 checksummed (got "${value}")`);
        }
        assert.ok(
          isHex32(cfg.swapPathHash),
          `${network}.swapPathHash must be a 0x-prefixed 32-byte hex (got "${cfg.swapPathHash}")`,
        );
      });
    }

    it("base and baseSepolia disagree on chain-specific addresses (catches copy-paste)", () => {
      const baseCfg = loadParams("base")[ROUTER_KEY] as RouterParameters;
      const sepoliaCfg = loadParams("baseSepolia")[ROUTER_KEY] as RouterParameters;

      assert.notEqual(
        baseCfg.usdc.toLowerCase(),
        sepoliaCfg.usdc.toLowerCase(),
        "Base mainnet USDC must not equal Base Sepolia USDC — config copy-paste detected",
      );
      assert.notEqual(
        baseCfg.swapRouter.toLowerCase(),
        sepoliaCfg.swapRouter.toLowerCase(),
        "Base mainnet swapRouter must not equal Base Sepolia swapRouter — config copy-paste detected",
      );
    });

    it("baseSepolia and forkBaseSepolia pin identical Sepolia chain dependencies", () => {
      const sepolia = loadParams("baseSepolia")[ROUTER_KEY] as RouterParameters;
      const fork = loadParams("forkBaseSepolia")[ROUTER_KEY] as RouterParameters;

      for (const field of ["usdc", "weth", "swapRouter", "swapPathHash"] as const) {
        assert.equal(
          sepolia[field].toLowerCase(),
          fork[field].toLowerCase(),
          `forkBaseSepolia.${field} must match baseSepolia.${field} (fork must mirror live chain)`,
        );
      }
    });
  });

  describe("deploy.ts parameter generation", () => {
    const inputs = {
      owner: "0x1111111111111111111111111111111111111111",
      usdc: "0x2222222222222222222222222222222222222222",
      weth9: "0x3333333333333333333333333333333333333333",
      uniswapV3SwapRouter: "0x4444444444444444444444444444444444444444",
      swapPathHash: `0x${"5".repeat(64)}`,
    };

    // deploy.ts rewrites the parameter file on every run. It must emit only the
    // block for the module it deploys, or the next deploy re-breaks the files above.
    for (const network of ["base", "baseSepolia", "forkBaseSepolia", "forkBase"]) {
      it(`${network} gets only the ${ROUTER_KEY} block`, () => {
        const params = settlementRouterParameters(network, inputs);
        assert.deepEqual(Object.keys(params), [ROUTER_KEY]);
        assert.deepEqual(Object.keys(params[ROUTER_KEY]).sort(), [...PRODUCTION_ROUTER_FIELDS].sort());
        assert.equal(params[ROUTER_KEY].weth, inputs.weth9);
        assert.equal(params[ROUTER_KEY].swapRouter, inputs.uniswapV3SwapRouter);
        assert.equal(settlementRouterModule(network), ROUTER_KEY);
      });
    }

    for (const network of ["localhost", "hardhat"]) {
      it(`${network} gets only the ${LOCAL_ROUTER_KEY} block`, () => {
        const params = settlementRouterParameters(network, inputs);
        assert.deepEqual(Object.keys(params), [LOCAL_ROUTER_KEY]);
        assert.deepEqual(Object.keys(params[LOCAL_ROUTER_KEY]).sort(), [...LOCAL_ROUTER_FIELDS].sort());
        assert.equal(settlementRouterModule(network), LOCAL_ROUTER_KEY);
      });
    }
  });

  describe("Localhost parameter file", () => {
    it("localhost.json uses ChannelApiSettlementRouterLocal with mock-router fields", () => {
      const params = loadParams("localhost");
      assert.ok(params[LOCAL_ROUTER_KEY], `localhost.json must declare ${LOCAL_ROUTER_KEY}`);
      assert.equal(
        params[ROUTER_KEY],
        undefined,
        `localhost.json must NOT declare ${ROUTER_KEY} (mocks USDC + swap router via the Local module)`,
      );

      const actualKeys = Object.keys(params[LOCAL_ROUTER_KEY]).sort();
      const expectedKeys = [...LOCAL_ROUTER_FIELDS].sort();
      assert.deepEqual(
        actualKeys,
        expectedKeys,
        `localhost.json ${LOCAL_ROUTER_KEY} key set drifted from the local module`,
      );

      const cfg = params[LOCAL_ROUTER_KEY] as RouterParameters;
      assert.ok(isAddress(cfg.owner), "localhost.owner must be a valid address");
      assert.equal(cfg.owner, getAddress(cfg.owner), "localhost.owner must be EIP-55 checksummed");
      assert.ok(isHex32(cfg.swapPathHash), "localhost.swapPathHash must be 0x-prefixed 32-byte hex");
    });
  });

  describe("Production module ↔ parameter parity", () => {
    it("ignition/modules/ChannelApiSettlementRouter.ts reads exactly the canonical field set", () => {
      const source = readFileSync(join(MODULES_DIR, "ChannelApiSettlementRouter.ts"), "utf-8");

      for (const field of PRODUCTION_ROUTER_FIELDS) {
        assert.match(
          source,
          new RegExp(`getParameter\\((["'])${field}\\1\\)`),
          `production module must call m.getParameter("${field}")`,
        );
      }

      const readParams = [...source.matchAll(/getParameter\((["'])([^"']+)\1\)/g)].map((match) => match[2]);
      assert.deepEqual(
        readParams.sort(),
        [...PRODUCTION_ROUTER_FIELDS].sort(),
        "production module must read only the canonical field set — extra/missing parameters detected",
      );
    });
  });

  describe("ISwapRouter02 ABI shape", () => {
    it("declares exactOutput(ExactOutputParams) returning amountIn (uint256)", () => {
      const abi = JSON.parse(readFileSync(join(ABI_DIR, "ISwapRouter02.abi.json"), "utf-8")) as Array<{
        type: string;
        name?: string;
        inputs?: Array<{ type: string; components?: Array<{ name: string }> }>;
        outputs?: Array<{ type: string; name: string }>;
      }>;

      const exactOutput = abi.find((entry) => entry.type === "function" && entry.name === "exactOutput");
      assert.ok(exactOutput, "ISwapRouter02 ABI must declare exactOutput");
      assert.equal(exactOutput.inputs?.length, 1, "exactOutput must take exactly one tuple parameter");

      const params = exactOutput.inputs?.[0];
      assert.equal(params?.type, "tuple", "exactOutput parameter must be a tuple (ExactOutputParams)");

      const componentNames = (params?.components ?? []).map((c) => c.name).sort();
      assert.deepEqual(
        componentNames,
        ["amountInMaximum", "amountOut", "path", "recipient"].sort(),
        "ExactOutputParams field set must match the on-chain Uniswap V3 SwapRouter02 calldata layout",
      );

      assert.equal(exactOutput.outputs?.[0]?.type, "uint256");
      assert.equal(exactOutput.outputs?.[0]?.name, "amountIn");
    });
  });
});

// The upgrade tooling resolves the channel beacon three ways: the Ignition
// deployment record, the generated exports (upgrade-driver.ts,
// validate-upgrade-params.ts, verify-upgrade.ts) and the generated upgrade
// parameters (the Ignition upgrade module). They must name the same address.
describe("Channel beacon address parity (Base Sepolia upgrade tooling)", () => {
  const deployedAddresses = JSON.parse(
    readFileSync("ignition/deployments/chain-84532/deployed_addresses.json", "utf-8"),
  ) as Record<string, string>;
  const recordedBeacon = deployedAddresses["ETSChannelFactory#ETSChannelBeacon"];

  it("the Ignition deployment records the channel beacon", () => {
    assert.ok(
      isAddress(recordedBeacon ?? ""),
      "deployed_addresses.json must record ETSChannelFactory#ETSChannelBeacon",
    );
  });

  for (const environment of ["baseSepolia", "staging"] as const) {
    it(`deployments.ts exports channelBeacon for ${environment}`, () => {
      const exported = deployments[environment]?.contracts.channelBeacon;
      assert.ok(
        exported,
        `deployments.${environment}.contracts.channelBeacon is missing; rerun generate-ignition-exports.ts`,
      );
      assert.equal(getAddress(exported), getAddress(recordedBeacon));
    });
  }

  it("the channel-profile upgrade manifest's beacon key resolves in deployments.ts", () => {
    const beaconSteps = channelProfileManifest.upgrades.filter((step) => step.type === "beacon");
    assert.equal(beaconSteps.length, 1);
    const step = beaconSteps[0];
    assert.ok(step.type === "beacon");
    const contracts = deployments.baseSepolia.contracts as Record<string, string | undefined>;
    assert.equal(getAddress(contracts[step.beaconKey] ?? ""), getAddress(recordedBeacon));
  });

  it("baseSepolia-upgrade.json points ETSChannelProfileUpgrade at the recorded beacon", () => {
    const params = loadParams("baseSepolia-upgrade");
    assert.equal(getAddress(params.ETSChannelProfileUpgrade.channelBeaconAddress), getAddress(recordedBeacon));
  });
});
