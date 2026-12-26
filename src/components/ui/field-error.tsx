// The message under a refused field (#133). `alert` announces it as soon as it appears; only the setup manager needs that.
export function FieldError({ id, message, alert = false }: { id: string; message?: string; alert?: boolean }) {
  if (!message) return null;
  return <p className="account-field-error" id={id} role={alert ? "alert" : undefined}>{message}</p>;
}
