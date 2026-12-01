# Discord commands for a node agent

A deployment can add an optional node agent for each enrolled resource. Choose a command name and bind the application, guild, operator and channel in deployment configuration. Remove an agent by disabling its gateway and revoking its command and credential.

Use `nodeCommandSchema(scope)` to build the command definition. It includes **status**, **models** and **ask**. Supply a service subcommand and handler only for a resource with a named service adapter. For example, an implementation can support starting an enrolled service after the operator confirms the machine and operation in Discord.

Use `syncGuildCommand` to inspect or register one named guild command. Pass a request transport and a function that verifies the application and its private operator channel. The registration result identifies the Discord command. Supply that ID to the interaction handler. Other registered commands stay in place.

Pass authenticated Discord interactions to `handleNodeInteraction`. The deployment supplies the status probe, model catalog, local inference adapter, live room verification, and a durable claim function from `openCommandClaims`. The operator selects a model from the resource and submits the question. The response contains the provider's usage record when available. A model reply is text.

For named service changes, use `ServiceIntents` on durable local storage. Bind the preview to the original message, application, operator, private room, command and resource revision. Inspect the service during preview. At confirmation, recheck the resource and use the intent ID as the adapter's idempotency key. If a worker exits after it claims the action, show the uncertain outcome and inspect the service. Never run the action again from that click.

## Verify an integration

Run the standalone command and service tests from the distribution root.

```sh
node --test tests/node-command*.test.mjs tests/node-service-intents.test.mjs
```

The tests use simulated Discord interactions and temporary state. For a live test, register one application in its private guild. Submit a status command as the enrolled operator. Compare the returned node with the selected application. Send a short question to a local model and check its model and host. Test a service preview with **Cancel**. Verify that an authorized **Confirm** produces one service receipt.

[Discord application commands](https://docs.discord.com/developers/interactions/application-commands) · [Discord interaction responses](https://docs.discord.com/developers/interactions/receiving-and-responding)
