"use strict";

document.addEventListener('DOMContentLoaded', () => {
  const seasonal = document.getElementById('seasonal-text');
  const product = seasonal.getAttribute('data-product').trim();
  const month = new Date().getMonth();
  const season = month === 11 || month <= 1 ? 'zima'
    : month <= 4 ? 'wiosna' : month <= 7 ? 'lato' : 'jesień';
  seasonal.textContent = `Badania wykazały, że ${season} to najlepszy czas na stosowanie ${product}. Dzięki stabilizacji średniej temperatury przyspieszają procesy metaboliczne w organizmie, a działanie produktu znacznie się zwiększa. Odchudzanie jest o 37% szybsze niż w innych porach roku.`;

  const date = new Date();
  const pad = number => number < 10 ? '0' + number : number;
  document.getElementById('campaign-date').textContent =
    `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`;

  // The reference runs both counters against the same display.
  let packCount = 49;
  const display = value => {
    document.querySelectorAll('.pack_count').forEach(element => { element.textContent = value; });
  };
  display(packCount);
  setTimeout(function tick() {
    packCount--;
    display(packCount);
    if (packCount > 5) setTimeout(tick, 60000);
  }, 0);

  const initial = 48;
  let value = initial;
  const saved = localStorage.getItem('counter');
  if (saved && saved > 0) value = saved;
  document.getElementById('pcs-left').textContent = value;
  setInterval(() => {
    if (value <= 0) value = initial;
    else value = parseInt(value) - 1;
    localStorage.setItem('counter', value);
    document.getElementById('pcs-left').textContent = value;
  }, 30000);
});
