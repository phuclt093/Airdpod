// Khả năng của tool là khai báo tường minh, không suy từ tên/category.
export function getToolCapabilities(tool) {
  const c = tool?.capabilities || {};
  const wallet = ['evm', 'asentum'].includes(c.wallet) ? c.wallet : 'none';
  return {
    wallet,
    browserOnly: wallet !== 'none' || c.browserOnly === true,
    dryRun: c.dryRun === 'wrap-unwrap' ? 'wrap-unwrap' : null,
    localSchedule: wallet === 'none' && c.localSchedule === true,
    cloudFarm: wallet === 'evm' && c.cloudFarm === true,
    walletDocs: typeof c.walletDocs === 'string' && c.walletDocs.startsWith('https://') ? c.walletDocs : '',
    faucet: typeof c.faucet === 'string' && c.faucet.startsWith('https://') ? c.faucet : '',
  };
}

export function toolExecutionState(tool, { mode = 'pages', evmConnected = false, asentumProvider = null, asentumAddress = '' } = {}) {
  const capabilities = getToolCapabilities(tool);
  const browser = mode === 'pages' || capabilities.browserOnly;
  const walletInstalled = capabilities.wallet !== 'asentum' || (
    typeof asentumProvider?.connect === 'function' && typeof asentumProvider?.getAddress === 'function'
  );
  return {
    ...capabilities,
    browser,
    canRun: (!browser || tool?.web !== false) && walletInstalled,
    walletInstalled,
    walletConnected: capabilities.wallet === 'evm' ? evmConnected : capabilities.wallet === 'asentum' ? Boolean(walletInstalled && asentumAddress) : false,
  };
}
