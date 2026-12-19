// Q dev helper: window.__qz.wrong() taps a wrong card, __qz.right() taps the right one.
window.__qz = {
  target() { const t = document.querySelector('#screen-quiz .qz-target').textContent.replace('!', '').toLowerCase(); return t; },
  cards() { return [...document.querySelectorAll('#screen-quiz .qz-card')]; },
  isRight(c) { return c.querySelector('.qz-name-t').textContent.toLowerCase() === this.target(); },
  right() { const c = this.cards().find((c) => this.isRight(c)); c.click(); return c.querySelector('.qz-name-t').textContent; },
  wrong(pref) { const c = this.cards().filter((c) => !this.isRight(c) && !c.disabled).sort((a, b) => (pref ? b.textContent.length - a.textContent.length : 0))[0]; c.click(); return c.textContent; },
};
