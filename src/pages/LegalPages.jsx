import React from "react";

function Page({ title, children }) {
  return (
    <article className="mx-auto w-full max-w-[720px] space-y-3 px-4 pb-8">
      <h1 className="font-semibold text-[var(--blue-700)]">{title}</h1>
      <div className="card space-y-3 p-4 text-sm leading-relaxed">{children}</div>
    </article>
  );
}

export function TermsPage() {
  return (
    <Page title="Terms of Use">
      <p>These Terms of Use apply to the CCC Meiran Central Parish app. By posting, replying, or uploading, you agree to follow them.</p>
      <p>You may not post sexual content, child sexual abuse or exploitation material, harassment, hate speech, threats, or illegal content. You may not impersonate others or misuse another member’s personal information.</p>
      <p>Parish admins may hide, restore, or remove content and may suspend accounts that break these terms. Offerings, tithes, and needs are donations and do not unlock badges or Premium.</p>
      <p>The app is provided for parish community use. Contact the parish office if you need help with your account.</p>
    </Page>
  );
}

export function GuidelinesPage() {
  return (
    <Page title="Community Guidelines">
      <p>Share encouragement, prayer, and parish life with care.</p>
      <p>Sexual content is not allowed. Child sexual abuse and exploitation are strictly prohibited and will be reported.</p>
      <p>Harassment, bullying, hate speech, and attacks on people or groups are not allowed.</p>
      <p>Illegal content, scams, and sharing private contact details without permission are not allowed.</p>
      <p>Use Report for harmful content and Block if you do not want to see a member. Blocking is separate from reporting.</p>
    </Page>
  );
}

export function PrivacyPage() {
  return (
    <Page title="Privacy Policy">
      <p>CCC Meiran Central Parish uses Google sign-in. We store your account id, display name, photo, and email on the parish server so the app can recognise you. Your email and phone are not shown on posts.</p>
      <p>Optional details include a phone number and a birth month and day. The birth year is never collected. Birthday greetings appear in Community only if you tick the share box.</p>
      <p>Posts, replies, reactions, prayer requests, and contact messages are stored so the parish app can show them. Download links are short-lived and limited to allowed members.</p>
      <p>You can delete your account from Profile. For 30 days you can restore it. After that, personal details are removed and earlier posts stay hidden.</p>
      <p>Payment, when Premium payments are enabled, is handled by Paystack. The parish app stores the payment reference, not your card number.</p>
    </Page>
  );
}

export function DeleteAccountPage() {
  return (
    <Page title="Delete my account">
      <p>To delete your CCC Meiran Central Parish account, sign in, open Profile, and choose Delete my account.</p>
      <p>Deletion hides your profile, posts, and replies from other members. You can restore the account within 30 days. After 30 days, personal details including email, phone, and birthday are removed, and the account stays hidden.</p>
      <p>If you cannot sign in, contact the parish through the Contact page and ask for account deletion.</p>
    </Page>
  );
}
