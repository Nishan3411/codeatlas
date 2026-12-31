const PATHS: Record<string, React.ReactNode> = {
  gauge: <><path d="M3 14.500a7 7 0 1 1 14 0" /><path d="m10 14.500 3.500-5" /></>,
  code: <path d="m7 5-4.500 5L7 15M13 5l4.500 5-4.500 5" />,
  galaxy: <><circle cx="10" cy="10" r="1.800" /><path d="M10 4.500c4 0 6.500 2.200 6.500 5M10 15.500c-4 0-6.500-2.200-6.500-5M14.500 13.500a6 6 0 0 1-3 1.700M5.500 6.500a6 6 0 0 1 3-1.700" /></>,
  search: <><circle cx="8.750" cy="8.750" r="5.250" /><path d="m12.700 12.700 4.300 4.300" /></>,
  ask: <><path d="M3 4.500h14v9.500H9.500L6 17v-3H3z" /><path d="M7 8h6M7 10.700h3.500" /></>,
  matrix: <path d="M3 3h14v14H3zM3 7.700h14M3 12.300h14M7.700 3v14M12.300 3v14" />,
  function: <path d="M13.500 3.500c-3 0-3.500 1.500-3.800 4L8.600 14c-.3 2-1 2.700-3 2.700M6.500 8.700h6.500" />,
  impact: <><circle cx="4.500" cy="10" r="1.700" /><path d="M8.500 6.500a5 5 0 0 1 0 7M11.500 4.200a8.500 8.500 0 0 1 0 11.600M14.500 2.500a12 12 0 0 1 0 15" /></>,
  book: <path d="M10 5.500C8 4 5.500 3.700 3 4v11.500c2.500-.3 5 0 7 1.500 2-1.500 4.500-1.800 7-1.500V4c-2.500-.3-5 0-7 1.500zm0 0V17" />,
  history: <><path d="M3.500 10a6.500 6.500 0 1 0 2-4.700L3.500 7.200" /><path d="M3.500 3.700v3.500H7M10 6.500V10l2.500 1.700" /></>,
  shelf: <path d="M3 4h14v4.500H3zM3 11.500h14V16H3zM6 6.250h2M6 13.750h2" />,
  plus: <path d="M10 4v12M4 10h12" />,
  plug: <path d="M7 3v4M13 3v4M5 7h10v2.500a5 5 0 0 1-10 0zM10 14.500V17" />,
  gear: <><circle cx="10" cy="10" r="2.500" /><path d="M10 2.800v2.400M10 14.800v2.400M2.800 10h2.400M14.800 10h2.400M4.900 4.900l1.700 1.700M13.400 13.400l1.700 1.700M4.900 15.100l1.700-1.700M13.400 6.600l1.700-1.700" /></>,
  close: <path d="m5 5 10 10M15 5 5 15" />,
  menu: <path d="M3 5.500h14M3 10h14M3 14.500h14" />,
  dots: <><circle cx="4.500" cy="10" r=".8" /><circle cx="10" cy="10" r=".8" /><circle cx="15.500" cy="10" r=".8" /></>,
  right: <path d="m7.500 4.500 5.500 5.500-5.500 5.500" />,
  split: <path d="M3 4h14v12H3zM10 4v12" />,
  dock: <path d="M3 4h14v12H3zM12.500 4v12" />,
  tree: <path d="M3 4h14v12H3zM7.500 4v12" />,
  sun: <><circle cx="10" cy="10" r="3.200" /><path d="M10 2.500v2M10 15.500v2M2.500 10h2M15.500 10h2M4.700 4.700l1.400 1.400M13.900 13.900l1.400 1.400M4.700 15.300l1.400-1.400M13.900 6.100l1.400-1.400" /></>,
  moon: <path d="M16.500 11.800A7 7 0 0 1 8.200 3.500a7 7 0 1 0 8.300 8.300z" />,
  check: <path d="m4 10.500 4 4 8-9" />,
  refresh: <><path d="M16.500 10a6.500 6.500 0 1 1-2-4.700l2 1.900" /><path d="M16.500 3.700v3.500H13" /></>,
  flag: <path d="M5 17V3.500h9.500L12 7l2.500 3.500H5" />,
  file: <path d="M5 3h6.500L15 6.500V17H5zM11.500 3v3.500H15" />,
  down: <path d="M10 3.500v9M6 9l4 4 4-4M4 16.500h12" />,
};

export function Icon({ name, size = 20 }: { name: string; size?: number }) {
  return (
    <svg className="icon" width={size} height={size} viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.500" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {PATHS[name]}
    </svg>
  );
}

/** Two brackets with a star between them: code, and the way to find your place in it. */
export function Mark({ size = 26 }: { size?: number }) {
  return (
    <svg className="logo" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true">
      <path d="M11.500 4.500 2.500 16l9 11.500M20.500 4.500l9 11.500-9 11.500" fill="none" stroke="currentColor" strokeWidth="2.800" strokeLinejoin="round" strokeLinecap="round" />
      <path className="logo-star" d="M16 8.500c.8 4.900 1.800 6.300 5.700 7.500-3.900 1.200-4.900 2.600-5.700 7.500-.8-4.900-1.800-6.300-5.700-7.500 3.900-1.200 4.900-2.600 5.700-7.500z" />
    </svg>
  );
}
