import React, { memo } from "react";

const upper = (s: string) => s.toUpperCase(); // -> external

export const Row = memo(function Row({ label }: { label: string }) { // -> external
  const parse = upper;
  return <td title={parse(label)}>{upper(label)}</td>; // -> src/ui/Row.tsx::upper
});
