# Card Printing Worker [![Build Status](https://github.com/leosac/card-printing-worker/actions/workflows/node.js.yml/badge.svg?branch=master)](https://github.com/leosac/card-printing-worker/actions/workflows/node.js.yml)
An autonomous (Node.js) server to generate bitmaps for cards (CR-80 and others), usually for card printers.

It can be used as a standalone microservice and is maintained/distributed as a core component of [Leosac Credential Provisioning](https://leosac.com/credential-provisioning/) solution.

# Run

## From source
 * Install [Node.js](https://nodejs.org/en/download) 24 LTS (>= 24.15).
 * `git clone https://github.com/leosac/card-printing-worker.git`
 * `cd card-printing-worker`
 * `npm install`
 * `npm run dev`

## With Docker
 * Install [Docker](https://docs.docker.com/engine/install/)
 * `docker pull leosac/leosac-card-printing-worker:latest`
 * `mkdir /var/local/cpw`
 * `docker create --name leosac-cpw --init --restart unless-stopped -p 4000:4000 -v /var/local/cpw/repo:/data/repository leosac/leosac-card-printing-worker:latest`
 * To log traces into a file instead of the console output, add the following parameters to the previous docker create command: `-v /var/local/cpw/logs:/data/logs -e LOGGING_TYPE=file -e LOGGING_LEVEL=http`
 * `docker start leosac-cpw`

## Using MSI package (Windows only)
 * Install latest MSI package
 * Start Leosac.PrintingWorker service (Leosac Credential Provisioning Printing Worker Service)

# Configuration
Configuration is done through environment variables. You can use dotenv to create such variables by creating *.env* file at the root folder. See [.env.example](https://github.com/leosac/card-printing-worker/blob/master/.env.example).

If using docker, define variables when creating the container with `-e VARIABLE=VALUE`.

 * **SECRET**: secret key for JWT token generation. If defined, API_KEY is also required and authentication mandatory for API calls.
 * **API_KEY**: API key used for authentication to get a valid JWT token for further API calls.
 * **PROVISIONING_SERVER**, **PROVISIONING_TOKEN** / **PROVISIONING_TOKEN_FILE**, **PROVISIONING_BUNDLE**, **PROVISIONING_PUBLIC_KEYS**, **PROVISIONING_INTERVAL**: templates from the team's bundle of Leosac Credential Provisioning Server (team page, Workers tab, *Provisioned by its bundle*), pulled with the worker's provisioning token (an unchanged bundle answers 304) or read from a downloaded file, signature checked against the pinned public keys of the server's `GET api/WorkerProvisioning/SigningKeys`. `POST /provisioning/sync` reads it again, `GET /provisioning` gives the revision applied and the last error. Bundle templates stay in memory and replace only those of the former bundle. See `.env.example`.

# Use
By default, the server can be reached on http://localhost:4000/.
The REST API is documented with an embedded Swagger UI on http://localhost:4000/swagger/ and also available [on SwaggerHub](https://app.swaggerhub.com/apis/LEOSAC/CardPrintingWorker/1.0.0#/).

JSON template samples can be found on [repository](https://github.com/leosac/card-printing-worker/tree/master/repository) folder.
Such templates have to follow [js-cardrendering](https://github.com/leosac/js-cardrendering) format and can easily be created with [js-cardeditor](https://github.com/leosac/js-cardeditor).
