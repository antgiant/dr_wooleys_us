#!/usr/bin/env python3
"""Writes the unsigned "Add Doctor Visit" shortcut. iPhones only accept it after it is signed on a Mac (see SETUP.md)."""
import plistlib, sys

TOKEN = "\ufffc"  # stands for a variable inside text
DICT, START, END, ALERT = (f"D0C70500-0000-4000-8000-00000000000{n}" for n in range(1, 5))


def output(uuid, name, key=None):
    ref = {"Type": "ActionOutput", "OutputUUID": uuid, "OutputName": name}
    if key:
        ref["Aggrandizements"] = [
            {"Type": "WFCoercionVariableAggrandizement", "CoercionItemClass": "WFDictionaryContentItem"},
            {"Type": "WFDictionaryValueVariableAggrandizement", "DictionaryKey": key},
        ]
    return ref


def attachment(ref):
    return {"Value": ref, "WFSerializationType": "WFTextTokenAttachment"}


def text(ref):
    return {"Value": {"string": TOKEN, "attachmentsByRange": {"{0, 1}": ref}}, "WFSerializationType": "WFTextTokenString"}


def action(name, **params):
    return {"WFWorkflowActionIdentifier": f"is.workflow.actions.{name}", "WFWorkflowActionParameters": params}


def field(key):
    return output(DICT, "Dictionary", key)


actions = [
    action("detect.dictionary", UUID=DICT, WFInput=attachment({"Type": "ExtensionInput"})),
    action("detect.date", UUID=START, CustomOutputName="Start", WFInput=attachment(field("start"))),
    action("detect.date", UUID=END, CustomOutputName="End", WFInput=attachment(field("end"))),
    action("detect.date", UUID=ALERT, CustomOutputName="Alert", WFInput=attachment(field("alert"))),
    action(
        "addnewevent",
        WFCalendarItemTitle=text(field("title")),
        WFCalendarItemDates=True,
        WFCalendarItemStartDate=text(output(START, "Start")),
        WFCalendarItemEndDate=text(output(END, "End")),
        WFCalendarItemLocation=text(field("location")),
        WFCalendarItemNotes=text(field("notes")),
        WFAlertTime="Custom",
        WFAlertCustomTime=text(output(ALERT, "Alert")),
    ),
    action("notification", WFNotificationActionTitle="Added to your calendar", WFNotificationActionBody=text(field("title"))),
]

workflow = {
    "WFWorkflowActions": actions,
    "WFWorkflowClientVersion": "2607.1.3",
    "WFWorkflowMinimumClientVersion": 900,
    "WFWorkflowMinimumClientVersionString": "900",
    "WFWorkflowHasShortcutInputVariables": True,
    "WFWorkflowIcon": {"WFWorkflowIconStartColor": 463140863, "WFWorkflowIconGlyphNumber": 59681},
    "WFWorkflowImportQuestions": [],
    "WFWorkflowInputContentItemClasses": ["WFStringContentItem"],
    "WFWorkflowTypes": [],
}

with open(sys.argv[1], "wb") as f:
    plistlib.dump(workflow, f, fmt=plistlib.FMT_BINARY)
