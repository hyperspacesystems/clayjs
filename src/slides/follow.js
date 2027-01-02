// Watching a coworker's slideshow on one's own screen. Whoever presents says which slide they are on and how many clicks
// it has had, in the message that says where they are in the deck: see presence.js.
const TEXT = {
  presents: (name) => name + " is presenting.",
  follow: "Follow along",
  ended: (name) => name + " stopped presenting.",
};
// A connection that comes back within this time changes nothing for who follows.
const GONE_MS = 20_000;

//   presence, commands, notice   presence.js, the app's commands and frame.notice
//   show()                       the slideshow that is open here, or null
//   open(from, then)             opens one at that slide, and calls then with it
export function createFollow({ presence, commands, notice, show, open, win = window }) {
  const told = new Set();
  let leader = null; // who is followed: { id, person, name }
  let line = "";
  let timer = null;

  function begin(one) {
    notice.hide(line);
    open(one.slide, (shown) => {
      leader = one;
      shown.lead(one, { follow: true });
      sync();
    });
  }
  function stopWaiting() {
    win.clearTimeout(timer);
    timer = null;
  }
  // Nobody who starts to follow comes back to a show that is over. Whoever went on by themselves reads on.
  function lost() {
    const { name } = leader;
    if (show()?.follows === false) {
      stopWaiting();
      leader = null;
      return show().lead(null);
    }
    show()?.stop();
    notice.show(TEXT.ended(name), { calm: true, dismiss: true });
  }
  function sync() {
    const all = presence.presenters();
    for (const id of [...told]) if (!all.some((one) => one.id === id)) told.delete(id);
    commands.set("follow", all.length ? () => begin(presence.presenters()[0] ?? all[0]) : null);
    if (leader) {
      const isHere = presence.isHere(leader.id);
      // Whoever was away comes back to the host as somebody new.
      const now = all.find(({ id }) => id === leader.id) ?? (isHere ? null : all.find(({ person }) => person === leader.person));
      if (now) {
        stopWaiting();
        leader = now;
        return show()?.lead(now);
      }
      if (isHere) return lost();
      timer ??= win.setTimeout(lost, GONE_MS);
      return;
    }
    if (line && !all.length) {
      notice.hide(line);
      line = "";
    }
    const one = show() ? null : all.find(({ id }) => !told.has(id));
    if (!one) return;
    told.add(one.id);
    line = TEXT.presents(one.name);
    notice.show(line, { label: TEXT.follow, run: () => begin(presence.presenters().find(({ id }) => id === one.id) ?? one), calm: true, dismiss: true });
  }
  return {
    sync,
    // The show that was open here is over.
    ended() {
      stopWaiting();
      leader = null;
      sync();
    },
    dispose: stopWaiting,
  };
}
