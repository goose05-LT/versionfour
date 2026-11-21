// Light, dark, or whatever the machine says.
//
// Its own file, loaded synchronously in the head rather than from app.js,
// for one reason: app.js is a module and modules are deferred, so the page
// would paint in the wrong theme and then correct itself. A flash of the
// wrong colours on every load is the sort of thing that makes software feel
// untrustworthy. An inline script would do the same job and is refused by
// our own CSP, which is the right trade.

(function theme() {
  var KEY = 'v4.theme';
  var CHOICES = ['light', 'dark', 'system'];

  function read() {
    try {
      var saved = window.localStorage.getItem(KEY);
      return CHOICES.indexOf(saved) >= 0 ? saved : 'system';
    } catch (err) {
      // Private windows and blocked storage both throw. System is the right
      // answer when we cannot remember what somebody chose.
      return 'system';
    }
  }

  function apply(choice) {
    if (choice === 'system') document.documentElement.removeAttribute('data-theme');
    else document.documentElement.setAttribute('data-theme', choice);
  }

  function set(choice) {
    var next = CHOICES.indexOf(choice) >= 0 ? choice : 'system';
    apply(next);
    try {
      window.localStorage.setItem(KEY, next);
    } catch (err) {
      // The theme still applies for this visit; it just will not be
      // remembered, which is better than refusing to change at all.
    }
    return next;
  }

  apply(read());

  window.v4Theme = { get: read, set: set, choices: CHOICES };
}());
