const paths = {
  plus: 'M12 5v14M5 12h14',
  document: 'M6 3h8l4 4v14H6zM14 3v5h4',
  arrow: 'M5 12h14m-6-6 6 6-6 6',
  close: 'm6 6 12 12M6 18 18 6',
  check: 'm5 12 4 4L19 6',
  clock: 'M12 8v4l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0',
  settings: 'M4 7h16M4 17h16M9 4v6m6 4v6',
  external: 'M14 3h7v7m0-7L10 14M10 3H4v17h17v-6',
  calendar: 'M4 5h16v16H4zM8 2v6m8-6v6M4 11h16',
  back: 'M19 12H5m6-6-6 6 6 6',
  chevron: 'm7 10 5 5 5-5',
  'chevron-up': 'm7 14 5-5 5 5',
  bell: 'M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.73 21a2 2 0 0 1-3.46 0',
};

/** Share a consistent line-icon vocabulary without another dependency. */
export function Icon({ name, size = 18 }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name] || paths.arrow} />
    </svg>
  );
}
