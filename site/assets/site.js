(function () {
  "use strict";
  var $ = function (s, r) { return (r || document).querySelector(s); }, all = function (s, r) { return Array.prototype.slice.call((r || document).querySelectorAll(s)); };

  // Copy buttons
  all("[data-copy]").forEach(function (button) {
    var idle = button.textContent, late;
    button.hidden = false;
    button.addEventListener("click", function () {
      var text = button.getAttribute("data-copy") || $("pre", button.parentNode).textContent;
      var say = function (word) { button.textContent = word; clearTimeout(late); late = setTimeout(function () { button.textContent = idle; }, 2500); };
      var old = function () {
        var t = document.createElement("textarea"), ok = false;
        t.value = text; t.style.position = "fixed"; t.style.opacity = "0"; document.body.appendChild(t); t.select();
        try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
        t.remove(); say(ok ? "Copied" : "Select and copy");
      };
      if (navigator.clipboard) navigator.clipboard.writeText(text).then(function () { say("Copied"); }, old); else old();
    });
  });

  // The example flow on the home page
  var picks = all("[data-pick]");
  picks.forEach(function (button) {
    button.addEventListener("click", function () {
      picks.forEach(function (other) { other.setAttribute("aria-pressed", String(other.getAttribute("data-pick") === button.getAttribute("data-pick"))); });
      all("[data-agent]").forEach(function (panel) { panel.hidden = panel.getAttribute("data-agent") !== button.getAttribute("data-pick"); });
    });
  });

  // The intro: plays once, only when it is on screen and motion is welcome
  var stage = $("#stage"), still = $("#still"), play = $("#play");
  if (stage && play) {
    var anim = null, state = "ready", loading = null, turn = 0;
    var show = function (next) {
      state = next; still.style.visibility = next === "playing" || next === "done" ? "hidden" : "visible";
      play.hidden = next !== "playing";
    };
    var script = function () { return new Promise(function (ok, no) { if (window.lottie) return ok(); var s = document.createElement("script"); s.src = "/assets/lottie.js"; s.onload = ok; s.onerror = no; document.head.appendChild(s); }); };
    var load = function () { return loading || (loading = Promise.all([script(), fetch("/assets/intro.json").then(function (r) { if (!r.ok) throw new Error("intro"); return r.json(); })])); };
    var start = function () {
      var mine = ++turn; if (anim) { anim.destroy(); anim = null; }
      show("loading");
      var late = setTimeout(function () { if (mine === turn) { turn++; show("ready"); } }, 8000);
      load().then(function (got) {
        if (mine !== turn) return; clearTimeout(late);
        anim = window.lottie.loadAnimation({ container: stage, renderer: "svg", loop: false, autoplay: false, animationData: JSON.parse(JSON.stringify(got[1])) });
        anim.addEventListener("complete", function () { if (mine === turn) show("done"); });
        var go = function () { if (mine === turn) { show("playing"); anim.goToAndPlay(0, true); } };
        if (!window.IntersectionObserver) return go();
        var eye = new IntersectionObserver(function (seen) { if (seen.some(function (x) { return x.isIntersecting; })) { eye.disconnect(); go(); } }, { threshold: 0.4 });
        show("ready"); eye.observe(stage);
      }).catch(function () { clearTimeout(late); if (mine === turn) { loading = null; show("broken"); } });
    };
    var skip = function () { if (state === "playing") { anim.goToAndStop(anim.totalFrames - 1, true); show("done"); } else if (state !== "done") { turn++; show("ready"); } };
    play.addEventListener("click", function () { skip(); $("#music").focus(); });
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) show("ready"); else start();

    // The whole intro, with its music. Browsers only allow sound after a click, so it never starts by itself.
    var film = $("#film"), music = $("#music"), again = $("#again"), said = $("#filmsay"), Sound = window.AudioContext || window.webkitAudioContext;
    if (film.showModal) {
      var sound = null, tune = null, reel = null, voice = null, take = 0, files = null;
      var get = function (name, how) { return fetch("/assets/" + name).then(function (r) { if (!r.ok) throw new Error(name); return r[how](); }); };
      var stop = function () { take++; if (voice) { try { voice.stop(); } catch (e) { /* it had ended */ } voice = null; } if (reel) { reel.destroy(); reel = null; } };
      var roll = function () {
        stop(); var mine = take; again.hidden = true; said.textContent = "Loading";
        if (Sound && !sound) sound = new Sound();
        if (sound) sound.resume();
        // Without the music the film still plays, and says so
        if (!files) files = Promise.all([script(), get("ident.json", "json"), sound ? get("ident.mp3", "arrayBuffer").then(function (data) { return new Promise(function (ok, no) { sound.decodeAudioData(data, ok, no); }); }).catch(function () { return null; }) : null]);
        files.then(function (got) {
          if (mine !== take) return;
          tune = got[2]; said.textContent = tune ? "" : "The music did not load.";
          if (!tune) files = null;
          reel = window.lottie.loadAnimation({ container: $("#screen"), renderer: "svg", loop: false, autoplay: false, animationData: JSON.parse(JSON.stringify(got[1])) });
          reel.addEventListener("complete", function () { if (mine === take) again.hidden = false; });
          if (tune) { voice = sound.createBufferSource(); voice.buffer = tune; voice.connect(sound.destination); voice.start(); }
          reel.goToAndPlay(0, true);
        }).catch(function () { files = null; if (mine === take) { said.textContent = "The intro did not load. Check your connection and try again."; again.hidden = false; } });
      };
      music.hidden = false;
      music.addEventListener("click", function () { skip(); film.showModal(); document.documentElement.style.overflow = "hidden"; roll(); });
      again.addEventListener("click", function () { roll(); $("#leave").focus(); });
      $("#leave").addEventListener("click", function () { film.close(); });
      film.addEventListener("close", function () { stop(); said.textContent = ""; document.documentElement.style.overflow = ""; });
      // In another tab the picture stops and the music would go on alone
      document.addEventListener("visibilitychange", function () { if (document.hidden && film.open) film.close(); });
    }
  }

  // A link to one question opens it
  var openOne = function () { var one = location.hash.length > 1 && document.getElementById(decodeURIComponent(location.hash.slice(1))); if (one && one.tagName === "DETAILS") { one.open = true; one.scrollIntoView(); } };
  addEventListener("hashchange", openOne); openOne();

  // The catalog
  var list = $("#list");
  if (list) {
    var rows = all(".row", list), q = $("#q"), tech = $("#tech"), sort = $("#sort"), topic = "all", chips = all(".chips button"), has = function (row, key, value) { return value === "all" || row.dataset[key].split(" ").indexOf(value) >= 0; };
    tech.value = new URLSearchParams(location.search).get("tech") || "all"; if (!tech.value) tech.value = "all";
    var draw = function () {
      var words = q.value.toLowerCase().split(/\s+/).filter(Boolean), n = 0;
      rows.sort(function (a, b) { return sort.value === "stars" ? b.dataset.stars - a.dataset.stars : a.dataset.date < b.dataset.date ? 1 : -1; }).forEach(function (row) {
        var fits = has(row, "tech", tech.value) && has(row, "use", topic) && words.every(function (w) { return row.dataset.words.indexOf(w) >= 0; });
        row.hidden = !fits; if (fits) n++; list.appendChild(row);
      });
      chips.forEach(function (c) { c.setAttribute("aria-pressed", String(c.value === topic)); });
      $("#found").textContent = n ? n + (n === 1 ? " skill" : " skills") : ""; $("#none").hidden = n > 0;
    };
    q.addEventListener("input", draw); tech.addEventListener("change", draw); sort.addEventListener("change", draw);
    chips.forEach(function (c) { c.addEventListener("click", function () { topic = c.value; draw(); }); });
    $("#clear").addEventListener("click", function () { q.value = ""; tech.value = "all"; topic = "all"; draw(); q.focus(); });
    $("#filters").hidden = false; draw();
  }

  // Submitting opens an issue on GitHub, already filled in. Nothing is sent from here.
  var form = $("#submit");
  if (form) {
    form.hidden = false;
    var known = JSON.parse(form.getAttribute("data-known")), repo = $("#repo"), hint = $("#repoh"), send = $("#send"), idleHint = hint.textContent;
    var parse = function (s) { var m = s.trim().match(/^(?:https?:\/\/)?(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+?)(?:\.git)?(?:\/(?:tree|blob)\/[^\/]+\/(.+?))?\/?$/i); return m ? { repo: m[1] + "/" + m[2], path: (m[3] || "").replace(/\/?SKILL\.md$/i, "") } : null; };
    var check = function () {
      var hit = parse(repo.value), id = hit && (hit.repo + "/" + hit.path).toLowerCase().replace(/\/$/, ""), dup = !!hit && known.some(function (k) { return k.id === id || (!hit.path && k.alone && k.repo === hit.repo.toLowerCase()); });
      var bad = repo.value.trim() && !hit;
      hint.textContent = dup ? "This one is already listed." : bad ? "Use a GitHub link, like github.com/owner/repository." : idleHint; hint.style.color = dup || bad ? "#A33A08" : "";
      var tech = $("#ftech").value.trim(), about = $("#fdesc").value.trim();
      send.disabled = !hit || dup || !tech || !about;
      return send.disabled ? null : { hit: hit, tech: tech, about: about };
    };
    form.addEventListener("input", check);
    form.addEventListener("submit", function (event) {
      event.preventDefault(); var ok = check(); if (!ok) return;
      var link = "https://" + repo.value.trim().replace(/^https?:\/\//i, "");
      var body = "**Repository:** " + link + "\n**Kind:** " + $("input[name=kind]:checked").value + "\n**Technology:** " + ok.tech + "\n**Helps with:** " + $("#fuse").value + "\n\n" + ok.about;
      window.open("https://github.com/andremellow/toscanini/issues/new?title=" + encodeURIComponent("Skill: " + (ok.hit.path || ok.hit.repo).split("/").pop()) + "&body=" + encodeURIComponent(body), "_blank", "noopener");
      $("#after").hidden = false;
    });
    check();
  }
})();
