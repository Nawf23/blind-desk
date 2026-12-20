import type { Address } from 'viem';

export type DeskId = 'live' | 'demo';

export type DeskConfig = {
  id: DeskId;
  name: string;
  desk: Address;
  oracle: Address;
  /** The demo desk uses a simulated price anyone can move, so the flow can be shown in seconds. */
  simulatedPrice: boolean;
  priceSource: string;
};

// v2 deployment (confidential fee + payout). Filled in from contracts/ignition/deployments/chain-97.
export const TOKEN: Address = '0x0000000000000000000000000000000000000001';

export const DESKS: Record<DeskId, DeskConfig> = {
  live: {
    id: 'live',
    name: 'Live desk',
    desk: '0x0000000000000000000000000000000000000002',
    oracle: '0x0000000000000000000000000000000000000003',
    simulatedPrice: false,
    priceSource: 'Chainlink BTC/USD',
  },
  demo: {
    id: 'demo',
    name: 'Demo desk',
    desk: '0x0000000000000000000000000000000000000004',
    oracle: '0x0000000000000000000000000000000000000005',
    simulatedPrice: true,
    priceSource: 'Simulated BTC/USD',
  },
};

export const CHAIN_ID = 97;
export const RPC_URL = 'https://bsc-testnet-rpc.publicnode.com';
export const SEPOLIA_RPC_URL = 'https://ethereum-sepolia-rpc.publicnode.com';
export const EXPLORER = 'https://testnet.bscscan.com';
export const GITHUB = 'https://github.com/Nawf23/blind-desk';
