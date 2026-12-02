#!/usr/bin/env bash
# Sets up Amazon SES to send Sew Swap's email, then switches deploy.env to it: ./setup-ses.sh
#
# This changes your AWS account (identity, IAM user and key). Skip it if SES is already set up by hand:
# make SMTP credentials in the SES console and let ./deploy.sh ask for them.
#
# Safe to run again: each run skips what's done and stops at the next thing only you can do
# (adding DNS records, waiting for AWS to approve production access). Needs the AWS CLI
# (brew install awscli) and gcloud, and deploy.env from a first ./deploy.sh run.
set -euo pipefail
cd "$(dirname "$0")"

DOMAIN=sew-swap.com
FROM_EMAIL=hello@$DOMAIN
FROM="Sew Swap <$FROM_EMAIL>"
IAM_USER=sew-swap-smtp
CONFIG=deploy.env
export AWS_REGION=${AWS_REGION:-us-east-2}
export AWS_PAGER=
SMTP_HOST_SES=email-smtp.$AWS_REGION.amazonaws.com

step() { printf '\n==> %s\n' "$*"; }
die() { printf '\n%s\n' "$*" >&2; exit 1; }
stop() { printf '\n%s\n' "$*"; exit 0; }  # waiting on someone else, not an error
yes_no() { local a; read -r -p "$1 [Y/n] " a; [[ ! $a =~ ^[Nn] ]]; }

command -v aws >/dev/null || die "Install the AWS CLI first: brew install awscli"
[ -f "$CONFIG" ] || die "Run ./deploy.sh once first, so $CONFIG exists."
source "$CONFIG"
CONTACT=${ADMIN_EMAILS%%,*}

step "AWS sign-in"
if ! aws sts get-caller-identity >/dev/null 2>&1; then
  echo "A browser window opens; sign in to your AWS account there."
  aws login
fi
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
echo "Signed in to AWS account $ACCOUNT, using SES in $AWS_REGION."
ses_error=$(aws sesv2 get-account 2>&1 >/dev/null || true)
if grep -qE 'SubscriptionRequired|OptInRequired' <<<"$ses_error"; then
  stop "AWS hasn't finished activating this account, so no service works yet. Sign in at
https://console.aws.amazon.com and finish anything it asks for (payment card, phone check, the free Basic
support plan), then wait for AWS's \"your account is ready\" email (minutes, up to 24 hours) and run this again."
fi

step "Domain $DOMAIN"
if ! aws sesv2 get-email-identity --email-identity "$DOMAIN" >/dev/null 2>&1; then
  aws sesv2 create-email-identity --email-identity "$DOMAIN" >/dev/null
  echo "Added $DOMAIN to SES."
fi
# Bounces go to mail.sew-swap.com, so SPF passes for our own domain too.
aws sesv2 put-email-identity-mail-from-attributes --email-identity "$DOMAIN" \
  --mail-from-domain "mail.$DOMAIN" --behavior-on-mx-failure USE_DEFAULT_VALUE
# Never send again to an address that bounced or marked us as spam (protects our reputation).
aws sesv2 put-account-suppression-attributes --suppressed-reasons BOUNCE COMPLAINT

identity() { aws sesv2 get-email-identity --email-identity "$DOMAIN" --query "$1" --output text; }
records=()
for token in $(identity DkimAttributes.Tokens); do
  records+=("${token}._domainkey|CNAME|${token}.dkim.amazonses.com")
done
records+=("mail|MX|10 feedback-smtp.$AWS_REGION.amazonses.com")
records+=("mail|TXT|v=spf1 include:amazonses.com ~all")
records+=("_dmarc|TXT|v=DMARC1; p=none")

# Any existing DMARC record is fine; the others must match.
in_dns() {
  local found
  found=$(dig +short "$2" "$1.$DOMAIN" | tr -d '"')
  if [ "$1" = _dmarc ]; then grep -q 'v=DMARC1' <<<"$found"; else grep -qiF "$3" <<<"$found"; fi
}
missing=()
for r in "${records[@]}"; do
  IFS='|' read -r host type value <<<"$r"
  in_dns "$host" "$type" "$value" || missing+=("$r")
done

if [ "$(identity VerifiedForSendingStatus)" != True ]; then
  if [ ${#missing[@]} -gt 0 ]; then
    echo "Add these DNS records for $DOMAIN where your domain's DNS is managed (for a former Google"
    echo "Domains name that's Squarespace: Domains > $DOMAIN > DNS > Custom records)."
    echo "Host is the part before .$DOMAIN; some DNS hosts want the full name instead."
    echo
    for r in "${missing[@]}"; do
      IFS='|' read -r host type value <<<"$r"
      if [ "$type" = MX ]; then
        printf '  Host: %-45s Type: MX     Priority: 10  Data: %s\n' "$host" "${value#10 }"
      else
        printf '  Host: %-45s Type: %-5s  Data: %s\n' "$host" "$type" "$value"
      fi
    done
    echo
    read -r -p "Press Enter once they're added (or Ctrl-C, and run this script again later). "
  fi
  printf 'Waiting for AWS to see the records. This usually takes minutes, sometimes hours'
  for _ in $(seq 1 60); do
    [ "$(identity VerifiedForSendingStatus)" = True ] && break
    printf '.'
    sleep 30
  done
  echo
  [ "$(identity VerifiedForSendingStatus)" = True ] ||
    stop "Not verified yet (DKIM status: $(identity DkimAttributes.Status)). Run this script again later."
fi
echo "$DOMAIN is verified for sending."
[ "$(identity MailFromAttributes.MailFromDomainStatus)" = SUCCESS ] ||
  echo "(The mail.$DOMAIN records aren't seen yet. That's fine; email still sends, and it fixes itself.)"

step "Production access"
if [ "$(aws sesv2 get-account --query ProductionAccessEnabled --output text)" != True ]; then
  review=$(aws sesv2 get-account --query Details.ReviewDetails.Status --output text)
  case $review in
    PENDING)
      stop "AWS is still reviewing the request. They answer by email to $CONTACT, usually within a day. Run this script again after that." ;;
    DENIED | FAILED)
      die "AWS turned the request down ($review). Open the SES console > Account dashboard to read why, and reply in that support case." ;;
  esac
  echo "New SES accounts can only email addresses they've verified, so we ask AWS to lift that."
  read -r -p "Contact email for AWS's answer [$CONTACT]: " answer
  CONTACT=${answer:-$CONTACT}
  aws sesv2 put-account-details --production-access-enabled --mail-type TRANSACTIONAL \
    --website-url "https://$DOMAIN" --contact-language EN --additional-contact-email-addresses "$CONTACT" \
    --use-case-description "Sew Swap (https://$DOMAIN) is a small site that runs community sewing swaps. \
People join with their own email address; sign-in is by an emailed link and code, so every address is \
confirmed by its owner. We send only transactional email to signed-up members: sign-in codes, partner \
announcements, reminders to confirm or ship, and package-shipped notices. No marketing and no bought lists. \
Volume is a few thousand emails a month, at most a few hundred in one day. The account-level suppression \
list is on for bounces and complaints, and we watch the SES reputation metrics."
  stop "Requested. AWS answers by email to $CONTACT, usually within a day. Run this script again after that."
fi
echo "Production access is on."

step "SMTP credentials"
if [ "${SMTP_HOST-}" = "$SMTP_HOST_SES" ]; then
  echo "$CONFIG already sends through SES. To make new credentials, delete its SMTP_HOST line and run this again."
  exit 0
fi
if ! aws iam get-user --user-name "$IAM_USER" >/dev/null 2>&1; then
  aws iam create-user --user-name "$IAM_USER" >/dev/null
fi
# This user can only send email, and only from sew-swap.com.
aws iam put-user-policy --user-name "$IAM_USER" --policy-name ses-send --policy-document "{
  \"Version\": \"2012-10-17\",
  \"Statement\": [{ \"Effect\": \"Allow\", \"Action\": \"ses:SendRawEmail\",
    \"Resource\": \"arn:aws:ses:$AWS_REGION:$ACCOUNT:identity/$DOMAIN\" }]
}"
[ "$(aws iam list-access-keys --user-name "$IAM_USER" --query 'length(AccessKeyMetadata)' --output text)" -lt 2 ] ||
  die "$IAM_USER already has 2 access keys. Delete an unused one in the IAM console, then run this again."
read -r KEY_ID SECRET_KEY < <(aws iam create-access-key --user-name "$IAM_USER" \
  --query 'AccessKey.[AccessKeyId,SecretAccessKey]' --output text)

# AWS's documented conversion from a secret access key to an SES SMTP password.
SMTP_PASSWORD=$(SECRET_KEY=$SECRET_KEY python3 -I -c '
import base64, hashlib, hmac, os, sys
key = ("AWS4" + os.environ["SECRET_KEY"]).encode()
for msg in ("11111111", sys.argv[1], "ses", "aws4_request", "SendRawEmail"):
    key = hmac.new(key, msg.encode(), hashlib.sha256).digest()
print(base64.b64encode(b"\x04" + key).decode())
' "$AWS_REGION")

step "Test email"
read -r -p "Send a test email to [$CONTACT]: " answer
TO=${answer:-$CONTACT}
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
printf 'machine %s login %s password %s\n' "$SMTP_HOST_SES" "$KEY_ID" "$SMTP_PASSWORD" >"$tmp/netrc"
printf 'From: %s\r\nTo: %s\r\nSubject: Sew Swap test email\r\nDate: %s\r\n\r\nAmazon SES is set up for Sew Swap.\r\n' \
  "$FROM" "$TO" "$(LC_ALL=C date -R)" >"$tmp/message"
# New credentials take a minute or so to work.
for attempt in $(seq 1 12); do
  if curl -sS --ssl-reqd --url "smtps://$SMTP_HOST_SES:465" --netrc-file "$tmp/netrc" \
    --mail-from "$FROM_EMAIL" --mail-rcpt "$TO" --upload-file "$tmp/message"; then
    echo "Sent. Check $TO (and its spam folder)."
    break
  fi
  [ "$attempt" = 12 ] && die "The test email failed. Nothing in $CONFIG or Secret Manager was changed."
  echo "Not accepted yet; trying again in 10 seconds."
  sleep 10
done

step "Switch Sew Swap to SES"
yes_no "Use SES for Sew Swap's email from now on?" || die "Left $CONFIG as it was."
printf '%s' "$SMTP_PASSWORD" | gcloud secrets versions add smtp-pass --data-file=- --project "$PROJECT" >/dev/null
{
  grep -vE '^(SMTP_HOST|SMTP_PORT|SMTP_USER|MAIL_FROM)=' "$CONFIG"
  printf '%s=%q\n' SMTP_HOST "$SMTP_HOST_SES" SMTP_PORT 465 SMTP_USER "$KEY_ID" MAIL_FROM "$FROM"
} >"$tmp/config"
mv "$tmp/config" "$CONFIG"
echo "Saved the SMTP password in Secret Manager and the settings in $CONFIG."
echo "The site keeps using the old settings until it's redeployed, so deploy now."
if yes_no "Run ./deploy.sh now?"; then
  ./deploy.sh
else
  echo "Run ./deploy.sh soon: new server instances read the new password but would pair it with the old username."
fi
echo
echo "Once it works, you can revoke the old Gmail App Password at https://myaccount.google.com/apppasswords"
