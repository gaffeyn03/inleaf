import React from 'react';
import App, { Mark } from './App.jsx';
import styles from './style.css';
export const inject = ['slots', 'locale', 'uiWorkspace'];
export function apply(ctx) {
  function Workbench(props) {
    return (
      <>
        <style>{styles}</style>
        <App {...props} ctx={ctx} />
      </>
    );
  }
  ctx.slots.inject('sidebar.panellist', () =>
    ctx.slots.register(
      { name: 'sidebar.panellist', id: 'inleaf', order: 29, label: 'inleaf' },
      Mark,
    ),
  );
  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: 'inleaf' }, Workbench));
}
