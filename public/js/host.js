const socket = io();

const gateCard = document.getElementById('gateCard');
const companyInput = document.getElementById('companyInput');
const gateError = document.getElementById('gateError');
const gateSubmitBtn = document.getElementById('gateSubmitBtn');

const roomCard = document.getElementById('roomCard');
const createCard = document.getElementById('createCard');
const codeDisplay = document.getElementById('codeDisplay');
const participantCount = document.getElementById('participantCount');
const rerollBtn = document.getElementById('rerollBtn');

const questionInput = document.getElementById('questionInput');
const optionsList = document.getElementById('optionsList');
const addOptionBtn = document.getElementById('addOptionBtn');
const pollTypeInputs = document.querySelectorAll('input[name="pollType"]');
const maxSelectRow = document.getElementById('maxSelectRow');
const maxSelectInput = document.getElementById('maxSelectInput');
const liveResultsInput = document.getElementById('liveResultsInput');
const createError = document.getElementById('createError');
const launchBtn = document.getElementById('launchBtn');

const currentPollCard = document.getElementById('currentPollCard');
const currentQuestion = document.getElementById('currentQuestion');
const currentStatusPill = document.getElementById('currentStatusPill');
const currentMeta = document.getElementById('currentMeta');
const currentResults = document.getElementById('currentResults');
const closePollBtn = document.getElementById('closePollBtn');
const reopenPollBtn = document.getElementById('reopenPollBtn');
const resetVotesBtn = document.getElementById('resetVotesBtn');

const historyCard = document.getElementById('historyCard');
const historyList = document.getElementById('historyList');

const MAX_OPTIONS = 12;

function addOptionRow(value = '') {
  const rows = optionsList.querySelectorAll('.option-row');
  if (rows.length >= MAX_OPTIONS) return;
  const row = document.createElement('div');
  row.className = 'option-row';
  row.innerHTML = `
    <input type="text" maxlength="120" placeholder="Answer ${rows.length + 1}" value="${value}" />
    <button type="button" class="secondary remove-option">✕</button>
  `;
  row.querySelector('.remove-option').addEventListener('click', () => {
    if (optionsList.querySelectorAll('.option-row').length > 2) row.remove();
  });
  optionsList.appendChild(row);
}

addOptionRow();
addOptionRow();
addOptionBtn.addEventListener('click', () => addOptionRow());

function syncMaxSelectVisibility() {
  const type = document.querySelector('input[name="pollType"]:checked').value;
  maxSelectRow.classList.toggle('hidden', type !== 'multiple');
}
pollTypeInputs.forEach((input) => input.addEventListener('change', syncMaxSelectVisibility));
syncMaxSelectVisibility();

function submitGate() {
  gateError.textContent = '';
  const companyName = companyInput.value.trim();
  if (!companyName) {
    gateError.textContent = 'Enter your company name.';
    return;
  }
  gateSubmitBtn.disabled = true;
  socket.emit('host:createRoom', { companyName });
}

gateSubmitBtn.addEventListener('click', submitGate);
companyInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') submitGate();
});

socket.on('host:authError', ({ message }) => {
  gateSubmitBtn.disabled = false;
  gateError.textContent = message;
});

socket.on('room:created', ({ code }) => {
  gateCard.classList.add('hidden');
  roomCard.classList.remove('hidden');
  createCard.classList.remove('hidden');
  codeDisplay.textContent = code;
});

socket.on('room:code', ({ code }) => {
  codeDisplay.textContent = code;
});

rerollBtn.addEventListener('click', () => socket.emit('host:rerollCode'));

launchBtn.addEventListener('click', () => {
  createError.textContent = '';
  const question = questionInput.value.trim();
  const options = [...optionsList.querySelectorAll('.option-row input')]
    .map((i) => i.value.trim())
    .filter(Boolean);
  const type = document.querySelector('input[name="pollType"]:checked').value;
  const liveResults = liveResultsInput.checked;
  const maxSelections = type === 'multiple' && maxSelectInput.value ? Number(maxSelectInput.value) : null;

  if (!question) {
    createError.textContent = 'Enter a question.';
    return;
  }
  if (options.length < 2) {
    createError.textContent = 'Add at least 2 answer options.';
    return;
  }
  if (maxSelections !== null && maxSelections < 1) {
    createError.textContent = 'Max selections must be at least 1.';
    return;
  }

  socket.emit('host:createPoll', { question, type, options, liveResults, maxSelections });
});

socket.on('host:error', ({ message }) => {
  createError.textContent = message;
});

closePollBtn.addEventListener('click', () => socket.emit('host:closePoll'));
reopenPollBtn.addEventListener('click', () => socket.emit('host:reopenPoll'));
resetVotesBtn.addEventListener('click', () => {
  if (confirm('Clear all votes for the current poll?')) socket.emit('host:resetVotes');
});

function renderBars(container, poll) {
  container.innerHTML = '';
  const total = poll.results ? poll.results.totalVotes : 0;
  poll.options.forEach((opt) => {
    const count = poll.results ? poll.results.counts[opt.id] || 0 : 0;
    const pct = total > 0 ? Math.round((count / total) * 100) : 0;
    const row = document.createElement('div');
    row.className = 'bar-row';
    row.innerHTML = `
      <div class="bar-label"><span>${escapeHtml(opt.text)}</span><span>${count} vote${count === 1 ? '' : 's'} (${pct}%)</span></div>
      <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
    `;
    container.appendChild(row);
  });
  const totalEl = document.createElement('p');
  totalEl.className = 'muted';
  totalEl.textContent = `${total} total vote${total === 1 ? '' : 's'}`;
  container.appendChild(totalEl);
}

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

socket.on('host:state', ({ code, participantCount: pc, poll, history }) => {
  codeDisplay.textContent = code;
  participantCount.textContent = `${pc} connected`;

  if (poll) {
    currentPollCard.classList.remove('hidden');
    currentQuestion.textContent = poll.question;
    currentStatusPill.textContent = poll.status;
    currentStatusPill.className = `pill ${poll.status}`;
    const typeLabel =
      poll.type === 'single'
        ? 'Single choice'
        : `Multiple choice${poll.maxSelections ? ` (up to ${poll.maxSelections})` : ''}`;
    currentMeta.textContent = `${typeLabel} · ${
      poll.liveResults ? 'Live results shown to participants' : 'Results revealed after close'
    }`;
    closePollBtn.disabled = poll.status !== 'open';
    reopenPollBtn.disabled = poll.status !== 'closed';
    renderBars(currentResults, poll);
  } else {
    currentPollCard.classList.add('hidden');
  }

  if (history && history.length) {
    historyCard.classList.remove('hidden');
    historyList.innerHTML = '';
    history.forEach((p) => {
      const item = document.createElement('div');
      item.className = 'history-item';
      const holder = document.createElement('div');
      item.appendChild(Object.assign(document.createElement('h3'), { textContent: p.question, style: 'margin:0 0 8px;font-size:0.95rem' }));
      item.appendChild(holder);
      renderBars(holder, p);
      historyList.appendChild(item);
    });
  } else {
    historyCard.classList.add('hidden');
  }
});

socket.on('room:closed', ({ reason }) => {
  alert('Room closed: ' + reason);
});
