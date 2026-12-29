"use client";

import { Suspense } from "react";
import { Shell } from "@/components/Shell";
import { Loading } from "@/components/ui";

export default function Page() {
  // useSearchParams needs a boundary, because the exported page is rendered without a query string.
  return (
    <Suspense fallback={<Loading />}>
      <Shell />
    </Suspense>
  );
}
