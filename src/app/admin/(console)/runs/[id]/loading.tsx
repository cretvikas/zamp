export default function Loading() {
  return (
    <div className="mx-auto grid max-w-[1280px] gap-8 px-4 py-14 md:px-8 lg:grid-cols-[minmax(0,1fr)_460px]" aria-label="Loading run">
      <div className="space-y-3">
        {Array.from({ length: 8 }, (_, i) => <div key={i} className="vg-skeleton h-9 rounded" />)}
      </div>
      <div className="vg-skeleton h-[560px] rounded-xl" />
    </div>
  );
}
