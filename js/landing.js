/* exported goStep, goBack */
"use strict";

const backgrounds = [
  '/media/bg-1-1-1920x0-c-default-v1.jpg',
  '/media/bg1-2-1-1920x0-c-default-v1.jpg',
  '/media/bg1-3-1920x0-c-default-v1.jpg'
];
let currentStep = 0;
    const checkIcon = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 66 66" fill="none">
  <path d="M63 30.24V33C62.9963 39.4693 60.9015 45.764 57.028 50.9455C53.1545 56.1269 47.7099 59.9175 41.5061 61.7517C35.3023 63.586 28.6718 63.3657 22.6034 61.1238C16.535 58.8818 11.354 54.7383 7.83288 49.3112C4.3118 43.8841 2.63937 37.4642 3.06503 31.009C3.49069 24.5537 5.99162 18.409 10.1948 13.4912C14.3981 8.57348 20.0784 5.14617 26.3886 3.72046C32.6988 2.29475 39.3008 2.94703 45.21 5.58002M63 9.00002L33 39.03L24 30.03"
  stroke="currentColor" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"/>
</svg>`;

    const prosData = [
        'Naturalne wsparcie<br>spalania tkanki tłuszczowej\n',
        'Pomoc w ograniczeniu<br>uczucia głodu i&nbsp;podjadania\n',
        'Wsparcie metabolizmu<br>przez całą dobę',
        'Wygodna kuracja<br>bez wychodzenia z domu'
    ];

    function prosHTML() {
        return prosData.map(t => `
    <div class="col-12 col-md-6 col-lg-3">
      <div class="pro-item">
        <div class="pro-icon">${checkIcon}</div>
        <div class="pro-text">${t}</div>
      </div>
    </div>`).join('');
    }

    function footerHTML() {
        return `<footer class="py-5">
    <nav class="d-flex flex-wrap justify-content-center gap-3 mb-3">
      <a href="/privacy-policy/pl" target="_blank">Polityka prywatności</a>
      <a href="/rules/pl" target="_blank">Regulamin</a>
    </nav>
  </footer>`;
    }

    function prosSectionHTML() {
        return `<div class="pros-bar my-4"><div class="row gy-3">${prosHTML()}</div></div>
  <div class="bottom-note py-3">
    OSTATNIE MIEJSCA W PROGRAMIE <br>
    Zgłoszenia są weryfikowane w czasie rzeczywistym. Jeśli widzisz tę ofertę – nadal możesz się zakwalifikować.
  </div>
  ${footerHTML()}`;
    }

    // ── Progress nav ───────────────────────────────────────────────────
    // activeStep: 2 = step1 (q1 done, q2 active), 3 = step2 (q1+q2 done, q3 active)
    function navHTML(activeStep) {
        const dots = [1, 2, 3].map((n, i) => {
            const dotNum = i + 1;
            const isDone = dotNum < activeStep;
            const isActive = dotNum === activeStep;
            const cls = isActive ? 'active' : '';
            const inner = isDone
                ? `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 19" fill="none"><path d="M7.99996 14.56L2.43996 9.00004L0.546631 10.88L7.99996 18.3334L24 2.33337L22.12 0.453369L7.99996 14.56Z" fill="currentColor"/></svg>`
                : n;
            return `<div class="step-dot ${cls} ${isDone ? 'done' : ''}">${inner}</div>`;
        });

        return `
    <button class="btn-back" onclick="goBack()">
      <svg xmlns="http://www.w3.org/2000/svg" width="28" height="28" viewBox="0 0 36 36" fill="none">
        <path d="M22.5 27L13.5 18L22.5 9" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>
      <span>COFNIJ</span>
    </button>
    <div class="progress-steps mx-auto">
      ${dots[0]}
      <div class="step-spacer"></div>
      ${dots[1]}
      <div class="step-spacer"></div>
      ${dots[2]}
    </div>
    `;
    }

    // ── Render ─────────────────────────────────────────────────────────
    function renderAll() {
        // pros/footer for step 0
        document.getElementById('pros-bar-0').innerHTML = prosHTML();
        document.getElementById('footer-0').innerHTML = footerHTML();
        // pros+footer for steps 1-6
        for (let i = 1; i <= 6; i++) {
            const el = document.getElementById(`pros-footer-${i}`);
            if (el) el.innerHTML = prosSectionHTML();
        }
        // nav bars – step 1 → progress pos 2 (q1 done, q2 active), step 2 → pos 3
        const navMap = { 'nav-1': 2, 'nav-2': 3 };
        Object.entries(navMap).forEach(([id, pos]) => {
            const el = document.getElementById(id);
            if (el) el.innerHTML = navHTML(pos);
        });
    }


function showStep(value) {
  const step = Number.isInteger(value) && value >= 0 && value <= 2 ? value : 0;
  currentStep = step;
  document.querySelectorAll('.step').forEach(element => {
    element.classList.toggle('active', element.id === `step-${step}`);
  });
  window.scrollTo({top: 0, behavior: 'auto'});
}

function goStep(value) {
  showStep(value);
  const url = new URL(window.location.href);
  if (currentStep === 0) url.searchParams.delete('step');
  else url.searchParams.set('step', String(currentStep));
  url.searchParams.delete('flow');
  history.pushState({step: currentStep}, '', url);
}

function goBack() {
  goStep(Math.max(0, currentStep - 1));
}

function restoreStep() {
  const raw = new URLSearchParams(window.location.search).get('step');
  const value = Number(raw ?? 0);
  if (Number.isInteger(value) && value >= 3 && value <= 6) {
    window.location.replace('/article/');
    return;
  }
  showStep(value);
}

document.querySelectorAll('.option[role="button"]').forEach(option => {
  option.addEventListener('keydown', event => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      option.click();
    }
  });
});
window.addEventListener('popstate', restoreStep);
renderAll();
document.getElementById('bg-layer').style.backgroundImage =
  `url('${backgrounds[Math.floor(Math.random() * backgrounds.length)]}')`;
restoreStep();
