// Spending cap: a Cloud Billing budget publishes its running cost to a Pub/Sub topic, and this
// function detaches the billing account from the project once the cost reaches the budget.
// Deployed by ../setup-spending-cap.sh.
const functions = require('@google-cloud/functions-framework');
const { CloudBillingClient } = require('@google-cloud/billing');

const billing = new CloudBillingClient();
const PROJECT = process.env.GOOGLE_CLOUD_PROJECT;

functions.cloudEvent('stopBilling', async (event) => {
  const note = JSON.parse(Buffer.from(event.data.message.data, 'base64').toString());
  const { costAmount, budgetAmount } = note;
  if (typeof costAmount !== 'number' || typeof budgetAmount !== 'number') {
    console.log('Ignoring a message without cost and budget amounts:', JSON.stringify(note));
    return;
  }
  if (costAmount < budgetAmount) {
    console.log(`Cost ${costAmount} is under the cap of ${budgetAmount}; nothing to do.`);
    return;
  }

  const name = `projects/${PROJECT}`;
  const [info] = await billing.getProjectBillingInfo({ name });
  if (!info.billingEnabled) {
    console.log('Billing is already off.');
    return;
  }
  await billing.updateProjectBillingInfo({ name, projectBillingInfo: { billingAccountName: '' } });
  console.log(`Cost ${costAmount} reached the cap of ${budgetAmount}: billing is now disabled for ${PROJECT}.`);
});
