const socket = io();

const joinCard = document.getElementById('joinCard');
const codeInput = document.getElementById('codeInput');
const nameInput = document.getElementById('nameInput');
const joinError = document.getElementById('joinError');
const joinBtn = document.getElementById('joinBtn');

const pollCard = document.getElementById('pollCard');
const joinedAs = document.getElementById('joinedAs');
const statusPill = document.getElementById('statusPill');
const questionText = document.getElementById('questionText');
const optionsContainer = document.getElementById('optionsContainer');
const submitVoteBtn = document.getElementById('submitVoteBtn');
const voteNote = document.getElementById('voteNote');
const resultsContainer = document.getElementById('resultsContainer');

const waitingCard = document.getElementById('waitingCard');

let myName = '';
let currentPollId = null;

function doJoin() {
  joinError.textContent = '';
  const code = codeInput.value.trim();
  const name = nameInput.value.trim();
  if (!code) {
    joinError.textContent = 'Enter the room code.';
    return;
  }
  socket.emit('participant:joinRoom', { code, name });
}

joinBtn.addEventListener('click', doJoin);
[codeInput, nameInput].forEach((el) =>
  el.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') doJoin();
  })
);

socket.on('room:error', ({ message }) => {
  joinError.textContent = message;
});

socket.on('registered', ({ name }) => {
  myName = name;
  joinCard.classList.add('hidden');
  joinedAs.textContent = `Joined as ${name}`;
});

function escapeHtml(str) {
  const div = document.createElement('div');
  div.textContent = str;
  return div.innerHTML;
}

function renderResults(poll) {
  if (!poll.results) {
    resultsContainer.innerHTML = '';
    return;
  }
  const total = poll.results.totalVotes;
  resultsContainer.innerHTML = '';
  poll.options.forEach((opt) => {
    const count = poll.results.counts[opt.id] || 0;
    const pct = total > 0 ? Math.round((count / total) * 100) : 0;
    const row = document.createElement('div');
    row.className = 'bar-row';
    row.innerHTML = `
      <div class="bar-label"><span>${escapeHtml(opt.text)}</span><span>${count} (${pct}%)</span></div>
      <div class="bar-track"><div class="bar-fill" style="width:${pct}%"></div></div>
    `;
    resultsContainer.appendChild(row);
  });
  const totalEl = document.createElement('p');
  totalEl.className = 'muted';
  totalEl.textContent = `${total} total vote${total === 1 ? '' : 's'}`;
  resultsContainer.appendChild(totalEl);
}

function renderPoll(poll) {
  waitingCard.classList.add('hidden');
  pollCard.classList.remove('hidden');
  currentPollId = poll.id;

  statusPill.textContent = poll.status;
  statusPill.className = `pill ${poll.status}`;
  questionText.textContent = poll.question;

  const closed = poll.status === 'closed';
  const inputType = poll.type === 'single' ? 'radio' : 'checkbox';
  const selected = new Set(poll.myVote || []);

  optionsContainer.innerHTML = '';
  poll.options.forEach((opt) => {
    const label = document.createElement('label');
    label.className = 'choice-option' + (selected.has(opt.id) ? ' picked' : '');
    label.innerHTML = `
      <input type="${inputType}" name="pollOption" value="${opt.id}" ${selected.has(opt.id) ? 'checked' : ''} ${closed ? 'disabled' : ''} />
      <span>${escapeHtml(opt.text)}</span>
    `;
    const input = label.querySelector('input');
    input.addEventListener('change', () => {
      if (inputType === 'radio') {
        optionsContainer.querySelectorAll('.choice-option').forEach((el) => el.classList.remove('picked'));
        label.classList.add('picked');
      } else {
        label.classList.toggle('picked', input.checked);
      }
    });
    optionsContainer.appendChild(label);
  });

  submitVoteBtn.classList.toggle('hidden', closed);
  submitVoteBtn.disabled = closed;
  voteNote.textContent = closed
    ? 'This poll is closed.'
    : poll.hasVoted
    ? 'You can change your vote until the host closes the poll.'
    : '';

  renderResults(poll);
}

submitVoteBtn.addEventListener('click', () => {
  const inputs = [...optionsContainer.querySelectorAll('input:checked')];
  const optionIds = inputs.map((i) => i.value);
  if (optionIds.length === 0) {
    voteNote.textContent = 'Select an option first.';
    return;
  }
  socket.emit('participant:vote', { pollId: currentPollId, optionIds });
});

socket.on('state:update', ({ poll }) => {
  if (!poll) {
    pollCard.classList.add('hidden');
    if (myName) waitingCard.classList.remove('hidden');
    currentPollId = null;
    return;
  }
  renderPoll(poll);
});

socket.on('room:closed', ({ reason }) => {
  alert('The host closed this room.');
  window.location.reload();
});
