// Test send through Cloudflare Email Sending, run on a prod Fly machine so it
// uses the real secrets. See SKILL.md, *Outbound*. __TO__ is replaced by the caller.
const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${process.env.CLOUDFLARE_ACCOUNT_ID.trim()}/email/sending/send`, {
  method: "POST",
  headers: { authorization: `Bearer ${process.env.CLOUDFLARE_EMAIL_API_TOKEN.trim()}`, "content-type": "application/json" },
  body: JSON.stringify({
    from: { address: "varsel@notegruva.no", name: "Notegruva" },
    to: "__TO__",
    subject: "Notegruva test: utgående e-post virker",
    text: "Dette er en test av utgående e-post fra Notegruva (Cloudflare Email Sending).",
    html: "<p>Dette er en test av utgående e-post fra Notegruva (Cloudflare Email Sending).</p>",
  }),
});
console.log(r.status, await r.text());
