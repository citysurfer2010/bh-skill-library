'use strict';
/**
 * The second step of the statement dialog, between it and BH Versand (prop-send.js).
 * link: { state: what the dialog shows, here(): still shown, render(), changed(), listChanged() }
 */
window.PropStatementShip = (() => {
  /** After BH Versand had its chance to write: is the statement on screen an older version than the stored one, whoever wrote it? */
  async function outdated(state, number) {
    await PropSend.record(number);
    const held = state.p.statement;
    const now = await PropApi.get('utility_statement', held.number).catch(() => null);
    // each version is drawn anew at most once, so this can never go round in circles
    if (!now || now.version === held.version || state.drawnFor === `${held.number}:${now.version}`) return false;
    state.drawnFor = `${held.number}:${now.version}`;
    return true;
  }

  /** The state of the shipment comes from BH Versand; while something is on its way it is asked again. */
  async function follow(link) {
    const { state } = link; const number = !state.viewing && state.status?.letter?.shipment;
    if (!number) { state.ship = null; return; }
    if (state.ship?.number !== number) { state.ship = { loading: true, number }; link.render(); }
    let ship;
    try {
      // what was sent and received goes into the statement; everything is drawn anew then
      if (state.p.released && !state.p.statement.received_on && (await outdated(state, number))) { if (link.here()) await link.changed(); return; }
      ship = await PropSend.load(number);
    } catch (e) { ship = { error: e.message, number }; }
    if (!link.here()) return;
    state.ship = ship;
    link.render();
    if (ship.kind === 'running') setTimeout(() => { if (link.here()) follow(link); }, 2000);
  }

  /** "Jetzt verschicken": hand over, then the one confirmation with what BH Versand would send. */
  async function send(link) {
    const { state } = link;
    const out = await state.letter.handOver();
    Object.assign(state, { ship: null, notice: '' });
    await link.changed();
    await PropSending.confirm(out.shipment, {
      onClose: () => { if (link.here()) follow(link); },
      onStarted: async (run) => {
        if (!link.here()) return;
        state.ship = { kind: 'running', number: out.shipment, lines: [] }; link.render();
        const problem = await PropSend.watch(run, link.here);
        if (!problem) await PropSend.markCase(out.shipment);
        if (!link.here()) return;
        state.notice = problem;
        await follow(link);
        await link.listChanged();
      } });
  }

  return { follow, send };
})();
