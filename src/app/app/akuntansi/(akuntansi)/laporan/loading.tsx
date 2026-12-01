import { PageSkeleton } from "@/components/blocks/page-skeleton";

export default function Loading() {
  return <PageSkeleton stats={4} rows={10} />;
}
