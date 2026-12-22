import type {UiNavigationItem} from '@fklrtw/haui';

/**
 * Official Google Material Symbols Outlined `aq_indoor` (`FILL@0;wght@400;GRAD@0;opsz@24`)
 * SVG icon served as the HAIC application favicon.
 *
 * Includes an embedded `<style>` block so the icon adapts to both light (`#1c2430`)
 * and dark (`#e3e3e3`) browser tab color schemes.
 */
export const HAIC_FAVICON_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" height="24" viewBox="0 -960 960 960" width="24">' +
  '<style>path{fill:#1c2430}@media (prefers-color-scheme:dark){path{fill:#e3e3e3}}</style>' +
  '<path d="M550-280q20 0 39-8t33-22l39-39-42-42-39 39q-6 6-14 8.5t-16 2.5q-8 0-16-2.5t-14-8.5l-38-38q-14-14-33-21.5t-39-7.5q-20 0-39 7.5T338-390l-39 39 42 42 39-39q6-6 14-8.5t16-2.5q8 0 16 2.5t14 8.5l38 38q14 14 33 22t39 8Zm0-120q20 0 39-8t33-22l39-39-42-42-39 39q-6 6-14 8.5t-16 2.5q-8 0-16-2.5t-14-8.5l-38-38q-14-14-33-21.5t-39-7.5q-20 0-39 7.5T338-510l-39 39 42 42 39-39q6-6 14-8.5t16-2.5q8 0 16 2.5t14 8.5l38 38q14 14 33 22t39 8Zm0-120q20 0 39-8t33-22l39-39-42-42-39 39q-6 6-14 8.5t-16 2.5q-8 0-16-2.5t-14-8.5l-38-38q-14-14-33-21.5t-39-7.5q-20 0-39 7.5T338-630l-39 39 42 42 39-39q6-6 14-8.5t16-2.5q8 0 16 2.5t14 8.5l38 38q14 14 33 22t39 8ZM160-160v-480l320-240 320 240v480H160Zm80-80h480v-360L480-780 240-600v360Zm240-270Z"/>' +
  '</svg>';

/**
 * Top-level navigation tabs displayed across all HAIC web UI pages.
 */
export const HAIC_NAVIGATION_ITEMS: readonly UiNavigationItem[] = [
  {id: 'insights', label: 'Insights', path: '/'},
  {id: 'settings', label: 'Settings', path: '/settings'},
  {id: 'dependency-graph', label: 'Dependency Graph', path: '/registry/dependency-graph'},
];
