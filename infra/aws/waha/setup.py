"""Creates the WAHA server (free, self-hosted WhatsApp HTTP API) for Job Finder's WhatsApp alerts. Run once with
admin AWS credentials: python infra/aws/waha/setup.py. Safe to run again: it reuses what already exists.

What it makes (all tagged app=seekers-rest, region ap-south-1):
- SSM /seekers-rest/waha-key (SecureString): a random API key. WAHA refuses any request without it.
- Security group seekers-rest-waha: port 3000 open ONLY to the scanner's security group. Nothing public.
- IAM role + instance profile seekers-rest-waha: read that key, and SSM Session Manager (no SSH, no open port 22).
- EC2 t3.micro (Amazon Linux 2023, IMDSv2) running devlikeapro/waha in Docker, NOWEB engine, session "default",
  session files kept on the instance (/opt/waha/sessions) so the link survives restarts.
- SSM /seekers-rest/waha-url: http://<private ip>:3000, and the scanner task definition gets WAHA_URL and
  WAHA_API_KEY from those two parameters.
"""
import json
import secrets
import time

import boto3

REGION, APP = "ap-south-1", "seekers-rest"
SCANNER_SG = "sg-081a5b34aecbc77de"
SUBNET = "subnet-07f0d36783d64274d"
TASK_FAMILY, EXEC_ROLE = "seekers-rest-scanner", "seekers-rest-scanner-exec"
TAGS = [{"Key": "app", "Value": APP}]
# This exact build, by checksum: "latest" would run whatever was published last, next to a linked WhatsApp account
IMAGE = "devlikeapro/waha:latest-2026.11.1@sha256:10269d02a020472ca6ed6d58a3a7c3a67cae6a551bb45ebdfe3492077121feaf"

USER_DATA = """#!/bin/bash
set -euo pipefail
dnf install -y docker
systemctl enable --now docker
if [ ! -f /swapfile ]; then fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile && echo '/swapfile swap swap defaults 0 0' >> /etc/fstab; fi
KEY=$(aws ssm get-parameter --region ap-south-1 --name /seekers-rest/waha-key --with-decryption --query Parameter.Value --output text)
mkdir -p /opt/waha/sessions
docker rm -f waha >/dev/null 2>&1 || true
docker run -d --name waha --restart unless-stopped -p 3000:3000 \\
  -v /opt/waha/sessions:/app/.sessions \\
  -e WAHA_API_KEY="$KEY" -e WHATSAPP_API_KEY="$KEY" \\
  -e WHATSAPP_DEFAULT_ENGINE=NOWEB -e WHATSAPP_START_SESSION=default -e WHATSAPP_RESTART_ALL_SESSIONS=True \\
  -e WHATSAPP_SWAGGER_ENABLED=False -e WAHA_DASHBOARD_ENABLED=False -e WAHA_PRINT_QR=False \\
  IMAGE_REF
"""


def main():
    ssm, ec2, iam, ecs = (boto3.client(s, region_name=REGION) for s in ("ssm", "ec2", "iam", "ecs"))
    account = boto3.client("sts", region_name=REGION).get_caller_identity()["Account"]
    key_arn = f"arn:aws:ssm:{REGION}:{account}:parameter/{APP}/waha-key"
    url_arn = f"arn:aws:ssm:{REGION}:{account}:parameter/{APP}/waha-url"

    try:
        ssm.get_parameter(Name=f"/{APP}/waha-key")
    except ssm.exceptions.ParameterNotFound:
        ssm.put_parameter(Name=f"/{APP}/waha-key", Type="SecureString", Value=secrets.token_urlsafe(32),
                          Description="WAHA API key (Job Finder WhatsApp alerts)", Tags=TAGS)

    vpc = ec2.describe_subnets(SubnetIds=[SUBNET])["Subnets"][0]["VpcId"]
    found = ec2.describe_security_groups(Filters=[{"Name": "group-name", "Values": [f"{APP}-waha"]}, {"Name": "vpc-id", "Values": [vpc]}])["SecurityGroups"]
    if found:
        sg = found[0]["GroupId"]
    else:
        sg = ec2.create_security_group(GroupName=f"{APP}-waha", Description="WAHA: port 3000 from the scanner only", VpcId=vpc,
                                       TagSpecifications=[{"ResourceType": "security-group", "Tags": TAGS}])["GroupId"]
        ec2.authorize_security_group_ingress(GroupId=sg, IpPermissions=[{"IpProtocol": "tcp", "FromPort": 3000, "ToPort": 3000,
                                             "UserIdGroupPairs": [{"GroupId": SCANNER_SG, "Description": "scanner"}]}])

    role = f"{APP}-waha"
    try:
        iam.get_role(RoleName=role)
    except iam.exceptions.NoSuchEntityException:
        iam.create_role(RoleName=role, Tags=TAGS, AssumeRolePolicyDocument=json.dumps({"Version": "2012-10-17", "Statement": [
            {"Effect": "Allow", "Principal": {"Service": "ec2.amazonaws.com"}, "Action": "sts:AssumeRole"}]}))
        iam.attach_role_policy(RoleName=role, PolicyArn="arn:aws:iam::aws:policy/AmazonSSMManagedInstanceCore")
        iam.put_role_policy(RoleName=role, PolicyName="waha-key", PolicyDocument=json.dumps({"Version": "2012-10-17", "Statement": [
            {"Effect": "Allow", "Action": "ssm:GetParameter", "Resource": key_arn},
            {"Effect": "Allow", "Action": "kms:Decrypt", "Resource": "*", "Condition": {"StringEquals": {"kms:ViaService": f"ssm.{REGION}.amazonaws.com"}}}]}))
        iam.create_instance_profile(InstanceProfileName=role)
        iam.add_role_to_instance_profile(InstanceProfileName=role, RoleName=role)
        time.sleep(15)  # new instance profiles take a moment before EC2 accepts them

    running = ec2.describe_instances(Filters=[{"Name": "tag:Name", "Values": [f"{APP}-waha"]},
                                              {"Name": "instance-state-name", "Values": ["pending", "running", "stopped"]}])["Reservations"]
    if running:
        inst = running[0]["Instances"][0]
    else:
        ami = ssm.get_parameter(Name="/aws/service/ami-amazon-linux-latest/al2023-ami-kernel-default-x86_64")["Parameter"]["Value"]
        inst = ec2.run_instances(ImageId=ami, InstanceType="t3.micro", MinCount=1, MaxCount=1, UserData=USER_DATA.replace("IMAGE_REF", IMAGE),
                                 IamInstanceProfile={"Name": role}, MetadataOptions={"HttpTokens": "required", "HttpPutResponseHopLimit": 1},  # the container can't ask for the server's own rights
                                 NetworkInterfaces=[{"DeviceIndex": 0, "SubnetId": SUBNET, "Groups": [sg], "AssociatePublicIpAddress": True}],
                                 BlockDeviceMappings=[{"DeviceName": "/dev/xvda", "Ebs": {"VolumeSize": 8, "VolumeType": "gp3", "Encrypted": True}}],
                                 TagSpecifications=[{"ResourceType": "instance", "Tags": TAGS + [{"Key": "Name", "Value": f"{APP}-waha"}]}])["Instances"][0]
    url = f"http://{inst['PrivateIpAddress']}:3000"
    ssm.put_parameter(Name=f"/{APP}/waha-url", Type="String", Value=url, Overwrite=True,
                      Description="WAHA server URL (private, scanner only)")

    pol = iam.get_role_policy(RoleName=EXEC_ROLE, PolicyName="main")["PolicyDocument"]
    res = pol["Statement"][0]["Resource"]
    res = res if isinstance(res, list) else [res]
    if key_arn not in res:
        pol["Statement"][0]["Resource"] = res + [key_arn, url_arn]
        iam.put_role_policy(RoleName=EXEC_ROLE, PolicyName="main", PolicyDocument=json.dumps(pol))

    td = ecs.describe_task_definition(taskDefinition=TASK_FAMILY, include=["TAGS"])
    d, c = td["taskDefinition"], td["taskDefinition"]["containerDefinitions"][0]
    if not any(s["name"] == "WAHA_URL" for s in c.get("secrets", [])):
        c["secrets"] = c.get("secrets", []) + [{"name": "WAHA_URL", "valueFrom": url_arn}, {"name": "WAHA_API_KEY", "valueFrom": key_arn}]
        keep = ["family", "taskRoleArn", "executionRoleArn", "networkMode", "containerDefinitions", "volumes",
                "requiresCompatibilities", "cpu", "memory", "runtimePlatform", "ephemeralStorage"]
        args = {k: d[k] for k in keep if k in d}
        if td.get("tags"):
            args["tags"] = td["tags"]
        ecs.register_task_definition(**args)
    print(json.dumps({"instance": inst["InstanceId"], "url": url, "security_group": sg}))


if __name__ == "__main__":
    main()
