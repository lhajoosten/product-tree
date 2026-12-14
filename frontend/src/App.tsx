export default function App() {
  return (
    <main className="min-h-screen bg-neutral-950 p-10 text-neutral-100">
      <h1 className="text-3xl font-semibold">Product Tree</h1>

      <p className="mt-2 text-neutral-400">Your workspace is ready.</p>

      <a href="/api/" className="mt-6 inline-block text-orange-300 hover:underline">
        Check API health
      </a>
    </main>
  );
}
