-- Phase 5. Lindentech's standards, as they are actually written today.
--
-- Every row here comes from Lindentech's own IT Maturity Assessment. The
-- titles, the reasons and the satisfactory wording are theirs, taken from
-- the Bourkes Real Estate report of 13/11/2026. Nothing has been invented:
-- where the report gave no how-to-assess line, the column is null and the
-- screen says so, because an empty guide and a guessed guide are different
-- facts.
--
-- The assessment has 109 items. Thirty are seeded here, which is every one
-- that appears in the report. The rest are in the assessment tool and have
-- to come across before the library is complete. A standard nobody has
-- written down is not a standard, so the gap is visible rather than quietly
-- filled in.
--
-- Standards are editable. Add, change, reweight or remove them. This is a
-- starting library, not a fixed one, and it is per tenant for the day
-- somebody other than Lindentech uses this.
--
-- Weights are a first pass and will be argued about, which is the point.

INSERT INTO standards (
  tenant_id, domain_id, key, title, why, how_to_assess, evidence_system,
  weight, satisfactory_descriptor, needs_attention_descriptor,
  at_risk_descriptor, auto_source, position, published_at
)
SELECT
  d.tenant_id,
  d.id,
  v.key,
  v.title,
  v.why,
  v.how_to_assess,
  v.evidence_system,
  v.weight,
  v.satisfactory,
  'Partially implemented, inconsistently applied, or missing key elements or coverage.',
  'Control not in place, unmanaged, unsupported, or creates an unacceptable risk or exposure.',
  v.auto_source,
  v.position,
  now()
FROM (VALUES

  -- Network and Internet -----------------------------------------------------
  ('network', 'net-business-internet', 'Business-grade internet with SLA',
   'A consumer service with no SLA and no committed restore time is not a foundation for a business that cannot trade without it.',
   'Assess connection type, SLA and MTTR, and whether the service is fit for critical business operations.',
   'Carrier contract, and the site record in VersionFour',
   4, 'Primary internet service is business-grade with appropriate SLA and support path.', NULL, 10),

  ('network', 'net-redundant-internet', 'Redundant internet for critical sites',
   'A secondary link should use a diverse carrier or technology to reduce common-mode failures. One cable, one carrier and one failure is a whole day lost.',
   'Confirm a second service exists, that it is on a different carrier or technology, and that failover has been tested rather than assumed.',
   'Firewall configuration, and the carrier contract',
   3, 'A redundant service is in place on a diverse path and failover has been tested.', NULL, 20),

  ('network', 'net-ngfw', 'Enterprise NGFW in place',
   'The perimeter is the one device every other control depends on. It also covers secure remote access patterns and avoiding unnecessary inbound exposure.',
   'Identify the firewall model, confirm it is vendor-supported and centrally managed, and check the security services are licensed and switched on.',
   'Meraki or Unifi, and the asset register',
   5, 'Site perimeter is protected by an enterprise next-gen firewall with modern security capabilities and managed configuration.', 'meraki', 30),

  ('network', 'net-segmentation', 'Network segmentation VLANs',
   'Flat networks increase blast radius. Segmentation improves security and makes troubleshooting possible. A smart TV and a domain controller should not share a broadcast domain.',
   'List the VLANs in use. Look for separate data, voice, guest, IOT and management networks, and check whether the default VLAN is still carrying production traffic.',
   'Unifi or Meraki network configuration',
   4, 'Networks are segmented by purpose, the default VLAN is unused, and inter-VLAN routing is controlled.', 'unifi', 40),

  ('network', 'net-wifi-secure', 'Secure Wi-Fi configuration',
   'Guest access should be isolated from corporate resources, and corporate Wi-Fi should not depend on a shared password that leaves with every departing staff member.',
   'Check the SSIDs, the authentication method on each, and whether guest traffic can reach anything internal.',
   'Unifi or Meraki wireless configuration',
   4, 'Corporate Wi-Fi uses enterprise authentication and guest access is isolated from corporate resources.', 'unifi', 50),

  ('network', 'net-switches-managed', 'All switches managed',
   'An unmanaged switch cannot carry a VLAN, cannot be monitored and cannot be looked at from anywhere but the comms cupboard. It is a blind spot in the middle of the network.',
   'Compare the switches in the asset register against the switches visible in the management platform. Anything in the first list and not the second is unmanaged.',
   'Unifi or Meraki device list, against the asset register',
   3, 'Every switch on site is a managed model, adopted into the management platform and visible.', 'unifi', 60),

  ('network', 'net-static-devices', 'Network devices outside the DHCP range',
   'Switches, access points, printers and other infrastructure should be statically addressed outside the DHCP pool. A lease that moves breaks a port forward, a print queue or a monitoring check, and the cause is never obvious.',
   'Compare the DHCP scope against the addresses the infrastructure devices are actually using. Anything inside the pool is a future outage.',
   'Unifi or Meraki client list, against the DHCP scope',
   2, 'Infrastructure devices are statically addressed outside the DHCP range and the addressing is documented.', 'unifi', 70),

  ('network', 'net-config-backup', 'Configuration backup and standard naming',
   'Enables repeatable support and faster recovery. A device nobody can name is a device nobody can hand over.',
   'Check that configuration is backed up, and that device names, SSIDs, VLANs and subnets follow the Lindentech convention.',
   'Unifi or Meraki, and the network documentation',
   3, 'Network configs are backed up and device naming, SSID, VLAN and subnet standards are consistently applied.', NULL, 80),

  ('network', 'net-monitoring', 'Network monitoring and alerting',
   'If it is not monitored, it is not supported. An outage a client reports before we do is an outage we were not managing.',
   'Confirm the network probe is in place and reachable, and that alerting goes somewhere a person reads.',
   'The monitoring platform',
   4, 'Network devices and links are monitored with alerting that reaches somebody who acts on it.', NULL, 90),

  ('network', 'net-port-forwards', 'Port forwards controlled and documented',
   'Every port forward is a hole somebody opened for a reason that may no longer exist. Reduces attack surface and improves auditability.',
   'List every forward on the firewall. Each one needs a description, a source restriction and somebody who still wants it.',
   'Firewall configuration',
   5, 'Inbound forwards are minimal, source-restricted, described, and reviewed.', NULL, 100),

  ('network', 'net-lifecycle', 'Lifecycle: network gear supported',
   'Out-of-support network gear increases security and outage risk, and the replacement always happens at the worst possible time.',
   'Check each network device against its vendor end-of-support date and its age.',
   'The asset register, which already carries age',
   3, 'Network equipment is vendor-supported and within agreed lifecycle, typically five years, with refresh planning.', 'assets', 110),

  -- Servers and Core Infrastructure ------------------------------------------
  ('servers', 'srv-os-supported', 'Supported server OS and platforms',
   'An unsupported OS stops receiving security updates, and supportability falls away with it.',
   'List the server operating systems and compare each against its vendor support date.',
   'NinjaRMM, and the asset register',
   5, 'All servers run vendor-supported operating systems and platforms; end-of-life upgrades are planned and executed.', 'ninja', 10),

  ('servers', 'srv-virtualisation', 'Virtualisation and workload separation',
   'Separation improves security, stability and recoverability. Everything on the host means everything fails together.',
   'Check whether workloads are virtualised and separated into fit-for-purpose VMs.',
   'The hypervisor, and the asset register',
   3, 'Server workloads are virtualised where appropriate and separated into fit-for-purpose VMs.', NULL, 20),

  ('servers', 'srv-secure-remote', 'Secure remote access, no open RDP',
   'Direct RDP exposure is one of the most common compromise vectors there is.',
   'Check the firewall for any inbound RDP. Confirm remote access goes through a gateway or VPN, and that any legacy forward has actually been removed rather than just restricted.',
   'Firewall configuration, and the server configuration',
   5, 'Remote administration is through a gateway or VPN with MFA, and no RDP is exposed directly.', NULL, 30),

  ('servers', 'srv-patching', 'Patching and reboot schedules',
   'Patching has to happen on a cadence somebody agreed, including exceptions for 24/7 workloads with tailored windows.',
   'Check the patch policy, the maintenance window and the last successful run.',
   'NinjaRMM',
   4, 'Servers are patched on a defined cadence with agreed maintenance windows and controlled reboot handling.', 'ninja', 40),

  ('servers', 'srv-monitoring', 'Monitoring and capacity health',
   'Monitoring thresholds should reduce noise and drive response. An alert nobody acts on trains people to ignore alerts.',
   'Check availability, performance, storage and key service monitoring, and whether the alerts are actionable.',
   'NinjaRMM',
   4, 'Servers are monitored for availability, performance, storage and key services with actionable alerting.', 'ninja', 50),

  ('servers', 'srv-hardware-lifecycle', 'Hardware warranty and lifecycle',
   'Out-of-warranty infrastructure creates extended outage risk. A failed host with no next-business-day parts cover is measured in days, not hours.',
   'Check the age and warranty status of each physical host, and whether a single failure takes out something there is no second of.',
   'The asset register, and the vendor warranty lookup',
   4, 'Physical infrastructure is in warranty, within agreed lifecycle, and refresh is planned before it expires.', 'assets', 60),

  ('servers', 'srv-ups', 'UPS and graceful shutdown',
   'Power events are a frequent cause of outages and corruption, and a dirty shutdown of a domain controller is a bad day.',
   'Confirm a UPS exists, that it is networked, that it is monitored, and that graceful shutdown is configured and has been tested.',
   'On site, and the monitoring platform',
   3, 'A monitored UPS protects core infrastructure and graceful shutdown is configured and tested.', NULL, 70),

  ('servers', 'srv-backup', 'Backup and restore integrated for servers',
   'Backups should support defined RPO and RTO targets. A backup nobody has restored from is a hypothesis.',
   'Check backup coverage, the schedule, the retention, and the date of the last tested restore.',
   'The backup platform',
   5, 'Server backup and restore processes are in place, monitored, and periodically tested.', NULL, 80),

  ('servers', 'srv-admin-breakglass', 'Admin access and break-glass controls',
   'Prevents uncontrolled admin access and supports incident response. Shared admin credentials make every incident unattributable.',
   'Check who holds privileged access, whether it is MFA protected and logged, and whether an emergency access path is defined and stored safely.',
   'The server configuration, and the credential store',
   4, 'Privileged access to server infrastructure is controlled, MFA-protected and logged; emergency access is defined.', NULL, 90),

  -- Endpoints ----------------------------------------------------------------
  ('endpoints', 'ep-os-supported', 'Supported OS edition and version',
   'Consumer editions such as Windows Home create manageability gaps, and an out-of-support version stops getting fixed.',
   'List the OS edition and version across the fleet. Look for Home editions and for anything past its end of support.',
   'NinjaRMM or Intune',
   4, 'All endpoints run a supported business edition and version, with upgrades planned before end of support.', 'ninja', 10),

  ('endpoints', 'ep-join-model', 'Standard join model',
   'Join model consistency is what makes policy, access and compliance possible at all.',
   'Check how devices are joined and whether the model is consistent. Hybrid should be deliberate, not residual.',
   'Entra, and Intune',
   3, 'Devices are joined to the standard identity model, Entra join by default and hybrid only where required, and are inventoried.', 'entra', 20),

  ('endpoints', 'ep-managed', 'Managed via MDM or RMM',
   'Unmanaged devices are difficult to secure and support, and they are invisible until they are a problem.',
   'Compare the device list in the management platform against the people who work there. The gap is the answer.',
   'Intune and NinjaRMM',
   4, 'Devices are centrally managed for configuration, inventory, remote support and compliance.', 'ninja', 30),

  ('endpoints', 'ep-provisioning', 'Automated provisioning',
   'Repeatable builds reduce drift and support costs, and they make a replacement machine a morning rather than a day.',
   'Check whether a deployment profile exists, whether it is current, and whether the last few builds actually used it.',
   'Intune Autopilot',
   2, 'New devices are provisioned automatically from a maintained standard build.', NULL, 40),

  ('endpoints', 'ep-patching', 'Patch management and update rings',
   'Phased rollout reduces risk while maintaining update compliance.',
   'Check the update rings, the deferral periods, and the compliance reporting.',
   'Intune or NinjaRMM',
   4, 'OS and key application updates are deployed on a defined cadence with visibility and reporting.', 'ninja', 50),

  ('endpoints', 'ep-protection', 'Endpoint protection and hardening',
   'Security baselines should be mandatory, not optional. An endpoint is where almost every incident starts.',
   'Confirm EDR is deployed and managed everywhere, and that a hardening baseline is applied rather than merely created.',
   'Defender, Huntress or the EDR console',
   5, 'EDR is deployed and managed, and baseline hardening is enforced across endpoints.', NULL, 60),

  ('endpoints', 'ep-encryption', 'Disk encryption and key escrow',
   'Protects data at rest on lost or stolen devices. Encryption without escrowed keys locks us out as well as the thief.',
   'Check encryption status across the fleet and confirm recovery keys are escrowed. A policy that exists but is not applied is not encryption.',
   'Intune',
   4, 'Disk encryption is enforced across endpoints and recovery keys are escrowed and retrievable.', 'entra', 70),

  ('endpoints', 'ep-health-lifecycle', 'Device health and lifecycle',
   'Ageing devices increase incidents and downtime, and the cost shows up as labour rather than as hardware.',
   'Check device age and health against the agreed refresh cycle. Anything past it and still in service is the list.',
   'NinjaRMM, and the asset register',
   3, 'Endpoints are within the agreed lifecycle and refresh is planned and budgeted.', 'ninja', 80),

  -- Identity and Access Management -------------------------------------------
  ('identity', 'idm-source-of-truth', 'Identity source of truth',
   'Every person should have one individual identity in the business collaboration platform. Shared accounts break attribution, survive departures and cannot be governed.',
   'Review the user list. Look for shared accounts, licensed accounts with no sign-in activity, and accounts that outlived the person.',
   'Entra, or the collaboration platform',
   4, 'Users have an individual identity in the appropriate platform, and shared accounts exist only with a documented business case.', 'entra', 10),

  -- Security -----------------------------------------------------------------
  ('security', 'sec-mfa-all-users', 'MFA enforced for all users',
   'MFA is the foundational control for identity protection, and the account that does not have it is the one that gets used.',
   'Check MFA registration and enforcement across every account, including service and synced accounts. An account excluded from enforcement is the finding.',
   'Entra sign-in and authentication methods reports',
   5, 'MFA is enforced for every account, with documented exceptions that are themselves controlled.', 'entra', 10),

  ('security', 'sec-conditional-access', 'Security defaults off, Conditional Access on',
   'Security defaults are a floor, not a policy. Conditional Access is how access is actually shaped by device, location and risk, and the two cannot both be on.',
   'Confirm security defaults are disabled and that Conditional Access policies exist, are enabled rather than report-only, and cover every account.',
   'Entra Conditional Access',
   5, 'Security defaults are disabled and Conditional Access policies are enabled and cover all users.', 'entra', 20)

) AS v(domain_key, key, title, why, how_to_assess, evidence_system,
       weight, satisfactory, auto_source, position)
JOIN technology_domains d
  ON d.key = v.domain_key
 AND d.tenant_id = '6d6f1d42-0001-4000-8000-00000000f4f4'
 AND d.deleted_at IS NULL;
