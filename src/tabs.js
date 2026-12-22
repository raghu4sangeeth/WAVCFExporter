'use strict';

const appTabs = Array.from(document.querySelectorAll('#app-tabs [role="tab"]'));

function activateTab(tab) {
  for (const candidate of appTabs) {
    const selected = candidate === tab;
    candidate.setAttribute('aria-selected', String(selected));
    candidate.tabIndex = selected ? 0 : -1;
    document.getElementById(candidate.getAttribute('aria-controls')).hidden = !selected;
  }
}

appTabs.forEach((tab, index) => {
  tab.addEventListener('click', () => activateTab(tab));
  tab.addEventListener('keydown', event => {
    let next;
    if (event.key === 'ArrowRight') next = (index + 1) % appTabs.length;
    else if (event.key === 'ArrowLeft') next = (index + appTabs.length - 1) % appTabs.length;
    else if (event.key === 'Home') next = 0;
    else if (event.key === 'End') next = appTabs.length - 1;
    else return;
    event.preventDefault();
    activateTab(appTabs[next]);
    appTabs[next].focus();
  });
});
