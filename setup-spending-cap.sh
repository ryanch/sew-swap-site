#!/usr/bin/env bash
# Stops Google Cloud spending at a limit: ./setup-spending-cap.sh
#
# A budget watches the project's cost and publishes it to a Pub/Sub topic. The function in
# billing-cap/ detaches the billing account from the project once the cost reaches the limit, which
# stops Cloud Run and Firestore. Billing data lags by hours, so set the limit well under what you can afford.
# Safe to run again. To bring the site back after it trips:
#   gcloud billing projects link PROJECT --billing-account=ACCOUNT_ID    then ./deploy.sh
# This covers Google Cloud only; Amazon SES bills on AWS and needs its own budget alert there.
set -euo pipefail
cd "$(dirname "$0")"

CONFIG=deploy.env
NAME=billing-cap

step() { printf '\n==> %s\n' "$*"; }

if ! command -v gcloud >/dev/null; then
  echo "The gcloud CLI isn't installed. Install it with:  brew install --cask google-cloud-sdk"
  exit 1
fi
gcloud auth print-access-token >/dev/null 2>&1 || gcloud auth login

# shellcheck source=/dev/null
[ -f "$CONFIG" ] && source "$CONFIG"
if [ -z "${PROJECT-}" ]; then
  echo "No PROJECT in $CONFIG. Run ./deploy.sh first."
  exit 1
fi
REGION=${REGION:-us-central1}

if [ -z "${SPEND_CAP-}" ]; then
  read -r -p "Turn billing off when spending reaches this many dollars [50]: " SPEND_CAP
  SPEND_CAP=${SPEND_CAP:-50}
fi
case $SPEND_CAP in '' | *[!0-9]*) echo "The limit must be a whole number of dollars."; exit 1 ;; esac
grep -v '^SPEND_CAP=' "$CONFIG" >"$CONFIG.tmp" || true
printf 'SPEND_CAP=%q\n' "$SPEND_CAP" >>"$CONFIG.tmp"
mv "$CONFIG.tmp" "$CONFIG"

export CLOUDSDK_CORE_PROJECT=$PROJECT
export CLOUDSDK_CORE_DISABLE_PROMPTS=1

ACCOUNT=$(gcloud billing projects describe "$PROJECT" --format='value(billingAccountName)')
ACCOUNT=${ACCOUNT#billingAccounts/}
if [ -z "$ACCOUNT" ]; then
  echo "$PROJECT has no billing account linked, so there is nothing to cap."
  exit 1
fi
SA=$NAME@$PROJECT.iam.gserviceaccount.com

step "Turning on the Google Cloud services"
gcloud services enable billingbudgets.googleapis.com cloudbilling.googleapis.com pubsub.googleapis.com \
  cloudfunctions.googleapis.com run.googleapis.com eventarc.googleapis.com cloudbuild.googleapis.com \
  artifactregistry.googleapis.com

step "Pub/Sub topic"
gcloud pubsub topics describe "$NAME" >/dev/null 2>&1 || gcloud pubsub topics create "$NAME"

step "Service account (may detach billing from $PROJECT)"
gcloud iam service-accounts describe "$SA" >/dev/null 2>&1 \
  || gcloud iam service-accounts create "$NAME" --display-name="Spending cap"
for i in 1 2 3 4 5; do
  gcloud projects add-iam-policy-binding "$PROJECT" --condition=None \
    --member="serviceAccount:$SA" --role=roles/billing.projectManager >/dev/null \
    && gcloud billing accounts add-iam-policy-binding "$ACCOUNT" \
      --member="serviceAccount:$SA" --role=roles/billing.admin >/dev/null && break
  echo "  (retrying in 10s)"
  sleep 10
done

step "Deploying the function (a few minutes)"
gcloud functions deploy "$NAME" --gen2 --runtime=nodejs22 --region="$REGION" --source=billing-cap \
  --entry-point=stopBilling --trigger-topic="$NAME" --service-account="$SA" \
  --set-env-vars="GOOGLE_CLOUD_PROJECT=$PROJECT"

step "Budget of \$$SPEND_CAP on this project"
TITLE="Sew Swap spending cap"
if gcloud billing budgets list --billing-account="$ACCOUNT" --format='value(displayName)' | grep -qx "$TITLE"; then
  BUDGET=$(gcloud billing budgets list --billing-account="$ACCOUNT" \
    --filter="displayName=\"$TITLE\"" --format='value(name)')
  gcloud billing budgets update "$BUDGET" --billing-account="$ACCOUNT" --budget-amount="$SPEND_CAP"
else
  gcloud billing budgets create --billing-account="$ACCOUNT" --display-name="$TITLE" \
    --filter-projects="projects/$PROJECT" --budget-amount="$SPEND_CAP" \
    --threshold-rule=percent=0.5 --threshold-rule=percent=0.8 --threshold-rule=percent=1.0 \
    --notifications-rule-pubsub-topic="projects/$PROJECT/topics/$NAME"
fi

cat <<EOF

Done. Billing for $PROJECT turns off when the cost reaches \$$SPEND_CAP. You also get emails at 50%, 80% and 100%.
To bring the site back after that:
  gcloud billing projects link $PROJECT --billing-account=$ACCOUNT
  ./deploy.sh
Amazon SES bills on AWS, outside this cap: set a budget alert in the AWS Billing console.
EOF
