/**
 * WHAT A SCREEN SAYS WHEN THIS DEVICE CANNOT RUN AN AI INTAKE.
 *
 * Both ways in that write words rather than take a photograph, `/add`'s "Log
 * with AI" and `/describe`'s composer, need the same three sentences, and
 * `/scan` already had them on its connect card. One component so the three
 * screens cannot drift, and so the managed sentences are written once.
 *
 * ── THE BUG THIS EXISTS FOR (0.20.0) ─────────────────────────────────────
 *
 * Both screens used to say "connect a provider" and link to `/settings/ai`.
 * On a managed instance nobody brings a provider, and `/settings/ai` redirects
 * to `/settings`, which has no AI row: the notice pointed at a door that is
 * not there. The BYOK sentence stays exactly as it was where it is true, and
 * the managed answer mirrors `/scan`'s `managed-missing` card.
 *
 * ── THE SIGNED-OUT BRANCH IS GONE (M204 spec 01) ─────────────────────────
 *
 * A third branch used to tell a signed-out visitor on a managed instance to
 * open a session again. Nobody could read it: signing out of a managed
 * instance locks the device, and the lock closes `/describe` and `/add`
 * before either one renders. The reasoning, and the lock exception that was
 * refused instead, are in `AiIntakeDoor`.
 *
 * ── THE MANAGED BRANCH IS THREE SENTENCES NOW (M212 spec 04) ─────────────
 *
 * "Ask your administrator" is true on an instance an organization runs and
 * false on a consumer instance, which has no administrator and whose real
 * reason is a date that passed. The three answers are told apart by
 * `resolveAllowanceDoor`, one module, so this notice, `/scan`'s connect card
 * and the account page cannot say three different things about one account.
 *
 * ── AND A FOURTH BRANCH THAT DOES HAVE A DOOR (M213 spec 05) ────────────
 *
 * On an instance with a biller behind it, "no allowance" is not a sentence
 * that stops: `/settings/plan` sells the thing that is missing. That branch is
 * chosen by `resolveAiIntakeDoor` from the handshake, never here, so this
 * component still says one thing per door and cannot disagree with `/scan`.
 *
 * The BYOK copy is a PROP because it is the one branch whose wording is the
 * screen's own: `/add` promises a whole meal in one sentence, `/describe`
 * explains why the box is dead, and each returns to its own screen after the
 * detour through settings.
 */
import { useTranslation } from 'react-i18next';
import { Figures } from '#app/components/figures';
import { Link } from '#app/components/link';
import type { AiIntakeDoor } from '#app/components/add/use-ai-connection';
import { PlanOfferCompact } from '#app/components/plans/plan-offer-compact';
import { formatNumericDate } from '#app/i18n/date-locale';

interface NoAiIntakeNoticeProps {
  door: AiIntakeDoor;
  /** The BYOK branch's own sentence, as a translated string. */
  byokMessage: string;
  /** The BYOK branch's link text. */
  byokLinkLabel: string;
  /** Where that link goes, carrying its own return. */
  byokHref: string;
}

const NOTICE_CLASS = 'text-xs text-muted-foreground';
/**
 * The one link in each of these sentences, with a thumb-sized hit area it does
 * not draw.
 *
 * AN `after:` OVERLAY RATHER THAN PADDING, because the link sits inside a
 * running 12 px sentence and any box model change would push the words around
 * it. The overlay is transparent, takes the link's own width, and reaches far
 * enough above and below the line to clear 44 px. `md` drops it: a pointer
 * hits the text itself.
 */
const LINK_CLASS =
  'relative text-primary underline-offset-4 hover:underline ' +
  'after:absolute after:inset-x-0 after:-inset-y-3.5 after:content-[""] md:after:content-none';

export function NoAiIntakeNotice({ door, byokMessage, byokLinkLabel, byokHref }: NoAiIntakeNoticeProps) {
  const { t, i18n } = useTranslation();

  // NO ALLOWANCE, in whichever of the three ways is true of this account. None
  // of them carries a link, because no page fixes any of them: on an
  // organization's instance a person does, and on a consumer instance the
  // sentence stops at what is true (M212 spec 04).
  if (door.kind === 'ask-admin') {
    return <p className={NOTICE_CLASS}>{t('aiIntake.noAllowance')}</p>;
  }
  // THE DATE, not "recently" and not "in 3 days": the instant is rendered in
  // the reader's own locale, so one sentence is right in every language.
  if (door.kind === 'allowance-ended') {
    return (
      <p className={NOTICE_CLASS}>
        <Figures text={t('aiIntake.allowanceEnded', { date: formatNumericDate(door.endedAt, i18n.language) })} />
      </p>
    );
  }
  if (door.kind === 'not-switched-on') {
    return <p className={NOTICE_CLASS}>{t('aiIntake.notSwitchedOn')}</p>;
  }
  // THE ONE ALLOWANCE ANSWER THAT HAS A PAGE (M213 spec 05). The three above
  // carry no link because no page fixes any of them; this one names
  // `/settings/plan`, which is exactly the door the `ask-admin` copy says does
  // not exist. The date is kept where there is one, for the reason
  // `allowance-ended` keeps it.
  //
  // THE DOOR IS AN OFFER NOW (M250/04). The sentence stays, as the card's
  // lead, and the link became the card's one button, with the lowest monthly
  // price above it once the offer is read. The card holds its height before
  // the price arrives, so the price fills a box already drawn.
  if (door.kind === 'plans') {
    // The card's button fills the card, so from `md` the card is no wider than a side column.
    return (
      <div className="md:max-w-85">
        <PlanOfferCompact
          placement="ai-limit"
          lead={
            door.endedAt === null ?
              t('aiIntake.plansNotSwitchedOn')
            : t('aiIntake.plansEnded', { date: formatNumericDate(door.endedAt, i18n.language) })
          }
        />
      </div>
    );
  }

  return (
    <p className={NOTICE_CLASS}>
      {byokMessage}{' '}
      <Link to={byokHref} className={LINK_CLASS}>
        {byokLinkLabel}
      </Link>
    </p>
  );
}

/**
 * WHAT A SCREEN SAYS WHEN THE CONNECTED SERVER CANNOT RUN THIS SCREEN'S TASK.
 *
 * A different fact from `NoAiIntakeNotice`: there IS an AI, and it has said, in
 * its own `/models`, that it does not do this. Same size and the same link
 * look as the notice above, so the two can share one reserved slot, and the
 * same shape: the sentence is the screen's own, the link goes to the one page
 * that can fix it.
 */
export function TaskUnsupportedNotice({
  message,
  linkLabel,
  href,
}: {
  /** The screen's own sentence, already translated. */
  message: string;
  linkLabel: string;
  href: string;
}) {
  return (
    <p className={NOTICE_CLASS}>
      {message}{' '}
      <Link to={href} className={LINK_CLASS}>
        {linkLabel}
      </Link>
    </p>
  );
}
