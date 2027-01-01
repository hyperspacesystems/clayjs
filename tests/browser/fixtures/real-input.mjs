// Input the test runner has no command for, on the page of the test that asks:
//   executeServerCommand('touch', [{ type: 'touchStart', points: [[x, y]] }, { type: 'touchMove', ... }, { type: 'touchEnd', points: [] }])
//     a real finger, in Chromium only
//   executeServerCommand('double-click', { x, y })
export const realInput = {
  name: 'real-input',
  async executeCommand({ command, payload, session }) {
    if (command !== 'touch' && command !== 'double-click') return undefined;
    const page = session.browser.getPage(session.id);
    if (command === 'double-click') {
      await page.mouse.dblclick(payload.x, payload.y);
      return true;
    }
    const client = await page.context().newCDPSession(page);
    for (const { type, points } of payload) {
      await client.send('Input.dispatchTouchEvent', { type, touchPoints: points.map(([x, y]) => ({ x, y })) });
      await page.waitForTimeout(20);
    }
    await client.detach();
    return true;
  },
};
