// The Faylo mark (#163, F-vein leaf): one filled even-odd path, bare, no tile. It is the only place the mark is drawn:
// the sidebar, the phone top bar and the login page use it. The browser-tab and app icons are separate files (#167).
export function BrandMark({ className = "" }: { className?: string }) {
  return (
    <svg
      aria-hidden="true"
      className={`size-6 shrink-0 text-mint ${className}`}
      fill="currentColor"
      viewBox="0 0 24 24"
    >
      <path
        d="M21 3H17A14 14 0 0 0 3 17V21H7A14 14 0 0 0 21 7ZM9 7.5H16.5V10H11.5V12H14.5V14.5H11.5V17H9Z"
        fillRule="evenodd"
      />
    </svg>
  );
}
