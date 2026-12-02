#!/usr/bin/env bash
# Stops Amazon SES spending at a monthly limit: ./setup-aws-spending-cap.sh
#
# An AWS budget watches the whole account's cost this month. At the limit, a budget action attaches a
# policy to the SES SMTP user (sew-swap-smtp, made by setup-ses.sh) that denies sending, so email stops
# but nothing is deleted. AWS updates budgets about three times a day, so the stop can be hours late.
# Safe to run again. To send email again (a new month does not do this for you):
#   aws iam detach-user-policy --user-name sew-swap-smtp --policy-arn POLICY_ARN
# Needs the AWS CLI and deploy.env from a first ./deploy.sh run. Google Cloud has its own cap: setup-spending-cap.sh.
set -euo pipefail
cd "$(dirname "$0")"

CONFIG=deploy.env
IAM_USER=sew-swap-smtp
BUDGET=sew-swap-aws-cap
POLICY=sew-swap-stop-sending
ROLE=sew-swap-budget-action
export AWS_PAGER=

step() { printf '\n==> %s\n' "$*"; }
die() { printf '\n%s\n' "$*" >&2; exit 1; }

command -v aws >/dev/null || die "Install the AWS CLI first: brew install awscli"
[ -f "$CONFIG" ] || die "Run ./deploy.sh once first, so $CONFIG exists."
# shellcheck source=/dev/null
source "$CONFIG"
CONTACT=${ADMIN_EMAILS%%,*}

step "AWS sign-in"
aws sts get-caller-identity >/dev/null 2>&1 || aws login
ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
echo "Signed in to AWS account $ACCOUNT."
aws iam get-user --user-name "$IAM_USER" >/dev/null 2>&1 \
  || die "No IAM user $IAM_USER. Run ./setup-ses.sh first."

if [ -z "${AWS_SPEND_CAP-}" ]; then
  read -r -p "Stop sending email when this month's AWS cost reaches this many dollars [20]: " AWS_SPEND_CAP
  AWS_SPEND_CAP=${AWS_SPEND_CAP:-20}
fi
case $AWS_SPEND_CAP in '' | *[!0-9]*) die "The limit must be a whole number of dollars." ;; esac
grep -v '^AWS_SPEND_CAP=' "$CONFIG" >"$CONFIG.tmp" || true
printf 'AWS_SPEND_CAP=%q\n' "$AWS_SPEND_CAP" >>"$CONFIG.tmp"
mv "$CONFIG.tmp" "$CONFIG"

step "Policy that blocks sending"
POLICY_ARN=arn:aws:iam::$ACCOUNT:policy/$POLICY
aws iam get-policy --policy-arn "$POLICY_ARN" >/dev/null 2>&1 || aws iam create-policy --policy-name "$POLICY" \
  --policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Deny","Action":["ses:SendRawEmail","ses:SendEmail"],"Resource":"*"}]}' >/dev/null
echo "$POLICY_ARN"

step "Role the budget uses to attach it"
ROLE_ARN=arn:aws:iam::$ACCOUNT:role/$ROLE
aws iam get-role --role-name "$ROLE" >/dev/null 2>&1 || aws iam create-role --role-name "$ROLE" \
  --assume-role-policy-document '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"budgets.amazonaws.com"},"Action":"sts:AssumeRole"}]}' >/dev/null
aws iam put-role-policy --role-name "$ROLE" --policy-name attach-stop-policy --policy-document "{
  \"Version\": \"2012-10-17\",
  \"Statement\": [{ \"Effect\": \"Allow\", \"Action\": [\"iam:AttachUserPolicy\", \"iam:DetachUserPolicy\"],
    \"Resource\": \"arn:aws:iam::$ACCOUNT:user/$IAM_USER\" }]
}"

step "Budget of \$$AWS_SPEND_CAP a month"
subscriber="[{\"SubscriptionType\":\"EMAIL\",\"Address\":\"$CONTACT\"}]"
limit="{\"Amount\":\"$AWS_SPEND_CAP\",\"Unit\":\"USD\"}"
if aws budgets describe-budget --account-id "$ACCOUNT" --budget-name "$BUDGET" >/dev/null 2>&1; then
  aws budgets update-budget --account-id "$ACCOUNT" --new-budget \
    "{\"BudgetName\":\"$BUDGET\",\"BudgetLimit\":$limit,\"TimeUnit\":\"MONTHLY\",\"BudgetType\":\"COST\"}"
else
  notify() {
    printf '{"Notification":{"NotificationType":"ACTUAL","ComparisonOperator":"GREATER_THAN","Threshold":%s,"ThresholdType":"PERCENTAGE"},"Subscribers":%s}' "$1" "$subscriber"
  }
  aws budgets create-budget --account-id "$ACCOUNT" \
    --budget "{\"BudgetName\":\"$BUDGET\",\"BudgetLimit\":$limit,\"TimeUnit\":\"MONTHLY\",\"BudgetType\":\"COST\"}" \
    --notifications-with-subscribers "[$(notify 50),$(notify 80),$(notify 99)]"
fi

step "Action at the limit"
if aws budgets describe-budget-actions-for-budget --account-id "$ACCOUNT" --budget-name "$BUDGET" \
  --query 'Actions[0].ActionId' --output text 2>/dev/null | grep -qv '^None$'; then
  echo "Already set. (To change the limit it applies at, delete the action in the AWS Budgets console and run this again.)"
else
  # IAM roles take a few seconds to become usable.
  for _ in 1 2 3 4 5 6; do
    aws budgets create-budget-action --account-id "$ACCOUNT" --budget-name "$BUDGET" \
      --notification-type ACTUAL --action-type APPLY_IAM_POLICY \
      --action-threshold ActionThresholdValue=100,ActionThresholdType=PERCENTAGE \
      --definition "IamActionDefinition={PolicyArn=$POLICY_ARN,Users=[$IAM_USER]}" \
      --execution-role-arn "$ROLE_ARN" --approval-model AUTOMATIC \
      --subscribers "SubscriptionType=EMAIL,Address=$CONTACT" && break
    echo "  (retrying in 10s)"
    sleep 10
  done
fi

cat <<EOF

Done. If this month's AWS cost reaches \$$AWS_SPEND_CAP, $IAM_USER is blocked from sending and $CONTACT is emailed.
You also get emails at 50%, 80% and 99%. To send again, detach the block:
  aws iam detach-user-policy --user-name $IAM_USER --policy-arn $POLICY_ARN
EOF
