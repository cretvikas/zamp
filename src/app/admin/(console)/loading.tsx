export default function Loading() {
  return (
    <div className="mx-auto max-w-[1280px] space-y-6 px-4 py-6 md:px-8" aria-label="Loading">
      <div className="vg-skeleton h-9 w-96 max-w-full rounded" />
      <div className="vg-skeleton h-44 rounded-xl" />
      <div className="vg-skeleton h-20 rounded-xl" />
      <div className="vg-skeleton h-96 rounded-xl" />
    </div>
  );
}
