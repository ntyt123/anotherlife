// 仅保存当前界面会话的展开选择；不写存档、不调用后台。
export function createViewFolds() {
  const choices = new Map();
  const keyOf = (gameId, name) => JSON.stringify([String(gameId ?? ''), String(name)]);
  function foldProps(gameId, name, defaultOpen = true) {
    const key = keyOf(gameId, name);
    return {
      open: choices.has(key) ? choices.get(key) : defaultOpen === true,
      onToggle(event) {
        const node = event?.currentTarget;
        if (!node || typeof node.open !== 'boolean') return;
        // 内层details的toggle不应覆盖外层的展开选择。
        if (event.target && event.target !== node) return;
        choices.set(key, node.open);
      },
    };
  }
  foldProps.set = (gameId, name, open) => { choices.set(keyOf(gameId, name), open === true); };
  foldProps.setMany = (gameId, names, open) => { for (const name of names) choices.set(keyOf(gameId, name), open === true); };
  return foldProps;
}
