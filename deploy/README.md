# Deploying on a VPS with Docker + Traefik

`docker-compose.yml` runs the service next to other apps on a VPS where Traefik handles HTTPS
(Hostinger's "Ubuntu with Docker and Traefik" template). No image build is needed:
the container downloads this repository from GitHub when it starts.

## Create the project

In hPanel → VPS → Docker Manager (or the Hostinger API), create a project named `sms-otp` from this URL
and paste the environment variables below:

```
https://raw.githubusercontent.com/danaxusss/sms-otp-service/main/deploy/docker-compose.yml
```

## Phone

Use **Cloud server** mode in the SMS Gateway app. The VPS can't reach a phone on your home Wi-Fi,
so it talks to the app's relay (`api.sms-gate.app`) and the phone connects to that relay.
Cloud mode has its own username and password, different from Local mode.

## Project environment variables

| Variable | Example | Notes |
|---|---|---|
| `SMS_HOST` | `sms.example.com` | DNS A record must point to the VPS |
| `OTP_SECRET` | 64 random hex chars | Required. Don't change it later, or pending codes stop working |
| `ADMIN_TOKEN` | 48+ random chars | Enables `/admin` to create website API keys |
| `WEBHOOK_TOKEN` | 32+ random chars | Enables delivery reports from the phone |
| `GATEWAY_USERNAME` / `GATEWAY_PASSWORD` | from the app | Cloud mode values |
| `DEFAULT_COUNTRY_CODE` / `ALLOWED_COUNTRY_CODES` | `212` | |
| `GITHUB_TOKEN` | fine-grained, read-only | Only while the repository is private |

## Create a website API key (PowerShell)

```powershell
$admin = @{ Authorization = "Bearer ADMIN_TOKEN" }
Invoke-RestMethod -Method Post -Uri "https://SMS_HOST/admin/clients" -Headers $admin -ContentType "application/json" -Body '{"name":"My Shop","senderName":"MyShop"}'
Invoke-RestMethod -Uri "https://SMS_HOST/admin/clients" -Headers $admin              # list
Invoke-RestMethod -Method Post -Uri "https://SMS_HOST/admin/clients/1/disable" -Headers $admin
```

Change a website's SMS name or message wording: see [docs/INTEGRATION.md, section 4](../docs/INTEGRATION.md#4-changing-the-wording-and-the-shop-name-site-owner).

## Update

Push to `main`, then restart the project (in hPanel: VPS → Docker Manager → Restart).
The container downloads the new code, runs `npm ci` and starts it.
