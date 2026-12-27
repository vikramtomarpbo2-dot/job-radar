# Where scans run

Scans run every hour on AWS ([infra/aws/README.md](../infra/aws/README.md)), with every free search switched on. Nothing needs setting up on a computer.

## Never connect your own computer to this repo as a runner

This repo is public. GitHub's [advice](https://docs.github.com/en/actions/reference/security/secure-use) is to never use a self-hosted
runner with a public repo: anyone can open a pull request, and its code could run on your computer. If you set one up earlier:

1. GitHub → the repository → Settings → Actions → Runners → the runner → Remove.
2. On that computer, in the `actions-runner` folder: `./svc.sh uninstall` (Windows: remove the service), then delete the folder.
3. Settings → Secrets and variables → Actions → Variables: delete `RUNNER`.
