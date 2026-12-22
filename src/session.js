'use strict';

async function stopSession(client, controller) {
  if (!client.pupBrowser) controller.abort();
  try {
    await client.destroy();
  } catch (error) {
    controller.abort();
    throw error;
  }
}

module.exports = { stopSession };
