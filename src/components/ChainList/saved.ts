export const USER_CHAIN_PREFIX = "_chain_";
export interface SavedChain {
  name: string;
  desc: string;
  filters: string[];
  stateJson: string; // full serialized state with options
}

export const loadUserChains = (): SavedChain[] => {
  const chains: SavedChain[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const key = localStorage.key(i);
    if (key?.startsWith(USER_CHAIN_PREFIX)) {
      try {
        chains.push(JSON.parse(localStorage.getItem(key) || ""));
      } catch {
        /* ignore */
      }
    }
  }
  return chains;
};
