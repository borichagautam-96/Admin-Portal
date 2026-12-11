/**
 * Corporate Admin Services Portal - service ratings
 *
 * Requesters: after a conference room or pantry service is over, the dashboard asks "How was it?" with five stars.
 * One tap sends the rating; a short comment is optional and can follow.
 * Admins: the dashboard shows the satisfaction score, the trend, the split by service and room, and the low ratings.
 */
const RatingsComponent = {
  items: [],          // services waiting for a rating; an item gets .rating once it has been rated this visit

  /* ---------- entry point, called by the dashboard after it has drawn its placeholders ---------- */
  async mount(isAdmin) {
    try {
      if (isAdmin) {
        const data = await API.request('/ratings/summary');
        this.paintSummary(data);
      } else {
        await this.loadPending();
      }
    } catch (e) {
      // ratings are a nice-to-have: never let them break the dashboard
      console.warn('Ratings unavailable:', e && e.message);
    }
  },

  /* the services waiting for a rating, painted on the dashboard card and on the home screen's compact bar */
  async loadPending() {
    try {
      const res = await API.request('/ratings/pending');
      this.items = (res.pending || []).map((p) => ({ ...p, rating: 0, comment: '' }));
      this.paintPrompt();
    } catch (e) {
      console.warn('Ratings unavailable:', e && e.message);
    }
  },

  /* ---------- stars ---------- */
  renderStarSvg() {
    return '<svg viewBox="0 0 24 24" width="28" height="28" aria-hidden="true"><path d="M12 2.6l2.9 5.9 6.5.95-4.7 4.6 1.1 6.5L12 17.5l-5.8 3.05 1.1-6.5L2.6 9.45l6.5-.95z"/></svg>';
  },

  // Five buttons, written 5..1 and shown 1..5 (CSS row-reverse), so that hovering a star lights it and every star below it.
  renderStarButtons(requestId) {
    const starHtml = this.renderStarSvg();
    return [5, 4, 3, 2, 1].map((n) =>
      `<button type="button" class="rate-star" data-onclick="RatingsComponent.rate(${jsArg(requestId)}, ${esc(n)})" aria-label="${esc(n)} out of 5" title="${esc(n)} out of 5">${starHtml}</button>`
    ).join('');
  },

  renderStaticStars(value) {
    const starHtml = this.renderStarSvg();
    return [5, 4, 3, 2, 1].map((n) => {
      const on = n <= value ? ' is-on' : '';
      return `<span class="rate-star is-static${esc(on)}">${starHtml}</span>`;
    }).join('');
  },

  /* ---------- requester: "How was it?" ---------- */
  renderPromptItem(it) {
    const when = `${it.date || ''} ${it.start_time || ''}–${it.end_time || ''}`.trim();
    const what = it.room ? `${it.service} · ${it.room}` : it.service;
    if (!it.rating) {
      const starsHtml = this.renderStarButtons(it.request_id);
      return `
        <div class="rate-item" data-rate-id="${esc(it.request_id)}">
          <div class="rate-item-info">
            <div class="rate-item-title">${esc(it.title)}</div>
            <div class="rate-item-meta">${esc(what)} &bull; ${esc(when)}</div>
          </div>
          <div class="rate-stars" role="group" aria-label="Rate ${esc(it.title)}">${starsHtml}</div>
          <button type="button" class="rate-skip" data-onclick="RatingsComponent.skip(${jsArg(it.request_id)})">Not now</button>
        </div>`;
    }
    const starsHtml = this.renderStaticStars(it.rating);
    const commentHtml = it.commentSent
      ? '<div class="rate-thanks-note">Comment sent. Thank you!</div>'
      : `<div class="rate-comment">
           <input type="text" class="form-input rate-comment-input" id="rateComment-${esc(it.request_id)}" maxlength="500" placeholder="Anything to add? (optional)"
             data-onkeydown="if (event.key === 'Enter') RatingsComponent.sendComment(${jsArg(it.request_id)})">
           <button type="button" class="btn btn-secondary btn-sm" data-onclick="RatingsComponent.sendComment(${jsArg(it.request_id)})">Send</button>
         </div>`;
    return `
      <div class="rate-item is-rated" data-rate-id="${esc(it.request_id)}">
        <div class="rate-item-info">
          <div class="rate-item-title">${esc(it.title)}</div>
          <div class="rate-item-meta">Thanks for rating &bull; ${esc(it.rating)} out of 5</div>
        </div>
        <div class="rate-stars is-static" aria-hidden="true">${starsHtml}</div>
        ${commentHtml}
        <button type="button" class="rate-skip" data-onclick="RatingsComponent.dismiss(${jsArg(it.request_id)})">Done</button>
      </div>`;
  },

  /* The home screen has no room for a list: it shows the first service in one slim row, then the next once that is done. */
  paintHubBar() {
    const host = document.getElementById('hubRatingsPrompt');
    if (!host) return;
    const it = this.items[0];
    if (!it) { host.innerHTML = ''; return; }
    const what = it.room ? `${it.service} \u00b7 ${it.room}` : it.service;
    const more = this.items.length > 1 ? `+${this.items.length - 1} more` : '';
    let bodyHtml;
    if (!it.rating) {
      const starsHtml = this.renderStarButtons(it.request_id);
      bodyHtml = `<div class="rate-stars" role="group" aria-label="Rate ${esc(it.title)}">${starsHtml}</div>
        <button type="button" class="rate-skip" data-onclick="RatingsComponent.skip(${jsArg(it.request_id)})">Not now</button>`;
    } else {
      const starsHtml = this.renderStaticStars(it.rating);
      bodyHtml = `<div class="rate-stars is-static" aria-hidden="true">${starsHtml}</div>
        <span class="rate-thanks-note">Thanks for rating!</span>
        <button type="button" class="rate-skip" data-onclick="RatingsComponent.dismiss(${jsArg(it.request_id)})">Next</button>`;
    }
    host.innerHTML = `
      <div class="rate-bar" role="group" aria-label="Rate a recent service">
        <span class="rate-bar-q">How was <strong>${esc(it.title)}</strong>? <small>${esc(what)}</small></span>
        ${bodyHtml}
        <span class="rate-bar-more">${esc(more)}</span>
      </div>`;
  },

  paintPrompt() {
    this.paintHubBar();
    const host = document.getElementById('ratingsPrompt');
    if (!host) return;
    if (!this.items.length) { host.innerHTML = ''; return; }
    const rowsHtml = this.items.map((it) => this.renderPromptItem(it)).join('');
    const cardStarHtml = this.renderStarSvg();
    host.innerHTML = `
      <section class="rate-card" aria-label="Rate your recent services">
        <div class="rate-card-head">
          <span class="rate-card-icon">${cardStarHtml}</span>
          <div>
            <div class="rate-card-title">How was it?</div>
            <div class="rate-card-sub">Tap a star to rate a recent service. It takes one second and helps us improve.</div>
          </div>
        </div>
        <div class="rate-list">${rowsHtml}</div>
      </section>`;
  },

  find(requestId) {
    return this.items.find((x) => String(x.request_id) === String(requestId));
  },

  async rate(requestId, stars) {
    const it = this.find(requestId);
    if (!it || it.busy) return;
    it.busy = true;
    try {
      await API.request('/ratings', { method: 'POST', body: { request_id: it.request_id, rating: Number(stars) } });
      it.rating = Number(stars);
      this.paintPrompt();
      const box = document.getElementById('rateComment-' + it.request_id);
      if (box && stars <= 3) box.focus();         // an unhappy tap is the one worth a word
    } catch (e) {
      if (window.Toast && Toast.error) Toast.error(e.message || 'Could not save your rating.');
    } finally {
      it.busy = false;
    }
  },

  async sendComment(requestId) {
    const it = this.find(requestId);
    const box = document.getElementById('rateComment-' + requestId);
    if (!it || !box) return;
    const text = box.value.trim();
    if (!text) { box.focus(); return; }
    try {
      await API.request('/ratings', { method: 'POST', body: { request_id: it.request_id, rating: it.rating, comment: text } });
      it.commentSent = true;
      this.paintPrompt();
    } catch (e) {
      if (window.Toast && Toast.error) Toast.error(e.message || 'Could not save your comment.');
    }
  },

  async skip(requestId) {
    const it = this.find(requestId);
    if (!it) return;
    try { await API.request('/ratings/skip', { method: 'POST', body: { request_id: it.request_id } }); } catch (e) { /* hide it anyway */ }
    this.dismiss(requestId);
  },

  dismiss(requestId) {
    this.items = this.items.filter((x) => String(x.request_id) !== String(requestId));
    this.paintPrompt();
  },

  /* ---------- admin: satisfaction panel ---------- */
  renderScore(avg) {
    return avg == null ? '—' : Number(avg).toFixed(1);
  },

  renderTrendChip(trend) {
    if (trend == null) return '';
    if (Math.abs(trend) < 0.05) return '<span class="sat-trend is-flat">No change vs the 30 days before</span>';
    const up = trend > 0;
    return `<span class="sat-trend ${up ? 'is-up' : 'is-down'}">${up ? '▲' : '▼'} ${esc(Math.abs(trend).toFixed(1))} vs the 30 days before</span>`;
  },

  renderDistribution(dist, total) {
    const rowsHtml = [5, 4, 3, 2, 1].map((n) => {
      const c = Number((dist || {})[String(n)] || 0);
      const pct = total ? Math.round((100 * c) / total) : 0;
      return `<div class="sat-dist-row"><span class="sat-dist-n">${esc(n)}★</span><span class="sat-dist-bar"><i style="width:${esc(pct)}%"></i></span><span class="sat-dist-c">${esc(c)}</span></div>`;
    }).join('');
    return `<div class="sat-dist">${rowsHtml}</div>`;
  },

  renderBreakdown(data) {
    const typeRowsHtml = (data.by_type || []).map((t) =>
      `<div class="sat-line"><span>${esc(t.label)}</span><span class="sat-line-val">${esc(this.renderScore(t.average))} <small>(${esc(t.count)})</small></span></div>`
    ).join('');
    const roomRowsHtml = (data.by_room || []).slice(0, 4).map((r) =>
      `<div class="sat-line"><span>${esc(r.room)}</span><span class="sat-line-val">${esc(this.renderScore(r.average))} <small>(${esc(r.count)})</small></span></div>`
    ).join('');
    const roomsHtml = roomRowsHtml ? `<div class="sat-sub">Rooms, best first</div>${roomRowsHtml}` : '';
    return `<div class="sat-break"><div class="sat-sub">By service</div>${typeRowsHtml}${roomsHtml}</div>`;
  },

  renderAttention(list) {
    if (!list || !list.length) return '';
    const itemsHtml = list.map((a) => {
      const starsHtml = this.renderStaticStars(a.rating);
      const noteHtml = a.comment ? esc(a.comment) : '<span class="sat-nocomment">No comment</span>';
      return `
        <button type="button" class="sat-att-item" data-onclick="window.RequestsComponent?.openRequestDrawer(${jsArg(a.request_id)})" title="Open this request">
          <span class="rate-stars is-static is-small" aria-hidden="true">${starsHtml}</span>
          <span class="sat-att-body"><strong>${esc(a.title)}</strong> &bull; ${esc(a.service)} &bull; ${esc(a.request_number)}<br>${noteHtml}</span>
          <span class="sat-att-by">${esc(a.by || '')}</span>
        </button>`;
    }).join('');
    return `<div class="sat-attention"><div class="sat-sub">Needs attention: low ratings</div>${itemsHtml}</div>`;
  },

  paintSummary(data) {
    const host = document.getElementById('satisfactionPanel');
    if (!host) return;
    if (!data || !data.count) {
      host.innerHTML = `
        <section class="sat-panel is-empty" aria-label="Customer satisfaction">
          <div class="sat-head"><div class="sat-title">Customer satisfaction</div></div>
          <p class="sat-empty">No ratings yet. After a conference room or pantry service takes place, the person who asked for it is invited to rate it with one tap, and the score appears here.</p>
        </section>`;
      return;
    }
    const scoreText = this.renderScore(data.average);
    const plural = data.count === 1 ? '' : 's';
    const starsHtml = this.renderStaticStars(Math.round(data.average));
    const trendHtml = this.renderTrendChip(data.trend);
    const distHtml = this.renderDistribution(data.distribution, data.count);
    const breakHtml = this.renderBreakdown(data);
    const attHtml = this.renderAttention(data.attention);
    host.innerHTML = `
      <section class="sat-panel" aria-label="Customer satisfaction">
        <div class="sat-head">
          <div class="sat-title">Customer satisfaction</div>
          <div class="sat-sub-title">Ratings given after conference room and pantry services</div>
        </div>
        <div class="sat-grid">
          <div class="sat-score">
            <div class="sat-score-num">${esc(scoreText)}<small>/5</small></div>
            <div class="rate-stars is-static" aria-hidden="true">${starsHtml}</div>
            <div class="sat-score-line"><strong>${esc(data.satisfied_pct)}%</strong> satisfied (4 or 5 stars) &bull; ${esc(data.count)} rating${esc(plural)}</div>
            ${trendHtml}
          </div>
          ${distHtml}
          ${breakHtml}
        </div>
        ${attHtml}
      </section>`;
  },
};

window.RatingsComponent = RatingsComponent;
