#!/usr/bin/env python3
"""Writes the unsigned "Schedule Doctor Visit" shortcut. iPhones only accept it after it is signed on a Mac (see SETUP.md).

The app passes JSON: action ("set" or "remove"), code, and for "set" also title, start, end, alert, location and notes.
Both can also pass email, a mailto: link that opens the ride request once the calendar is right.
Every event the shortcut adds has the visit's code in its notes. Both actions first remove the event with that code, so
"set" also replaces an event when a visit changes. Each event found is checked for the code a second time before it is
removed, so that a search that matched too much could not take anything else with it. The iPhone also asks first.

Adding the shortcut asks which calendar visits go to. Calendars differ from phone to phone, so it cannot be set here.
"""
import plistlib, sys

TOKEN = "\ufffc"  # stands for a variable inside text
DICT, CODE, ACTION, FOUND, IF_CODE, EACH, IF_MATCH, IF_SET, EMAIL, IF_EMAIL, URL, NOTES = (
    f"D0C70500-0000-4000-8000-0000000000{n:02d}" for n in range(1, 13)
)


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


def plain(words):
    return {"Value": {"string": words, "attachmentsByRange": {}}, "WFSerializationType": "WFTextTokenString"}


def get_value(uuid, name, key):
    return action("getvalueforkey", UUID=uuid, CustomOutputName=name, WFGetDictionaryValueType="Value", WFDictionaryKey=key,
                  WFInput=attachment(output(DICT, "Dictionary")))


def action(name, **params):
    return {"WFWorkflowActionIdentifier": f"is.workflow.actions.{name}", "WFWorkflowActionParameters": params}


def field(key):
    return output(DICT, "Dictionary", key)


def begin_if(group, ref, condition, value=None):
    """To compare text, ref has to come from a Text action and value has to be text() or plain(). With a dictionary value
    or a bare string, Shortcuts stops with "Please choose a value for each parameter in this action"."""
    params = {"GroupingIdentifier": group, "WFControlFlowMode": 0, "WFCondition": condition,
              "WFInput": {"Type": "Variable", "Variable": attachment(ref)}}
    if value is not None:
        params["WFConditionalActionString"] = value
    return action("conditional", **params)


def end_if(group):
    return action("conditional", GroupingIdentifier=group, WFControlFlowMode=2)


IS, CONTAINS, HAS_VALUE = 4, 99, 100
IN_THE_NEXT, YEARS = 1000, 4
EVENT = {"Type": "Variable", "VariableName": "Repeat Item"}
EVENT_NOTES = {**EVENT, "Aggrandizements": [{"Type": "WFPropertyVariableAggrandizement", "PropertyName": "Notes"}]}
code = output(CODE, "Code")
CALENDAR = {"Title": "Calendar", "IsAllCalendar": False}  # shown first; each person picks their own

find_event = action(
    "filter.calendarevents",
    UUID=FOUND,
    WFContentItemFilter={
        "Value": {
            "WFActionParameterFilterPrefix": 1,
            "WFActionParameterFilterTemplates": [
                # Find Calendar Events always has a Start Date row, which cannot be removed. Without it nothing is found.
                {"Property": "Start Date", "Operator": IN_THE_NEXT, "Bounded": True, "Removable": False, "Values": {"Number": "2", "Unit": YEARS}},
                {"Property": "Notes", "Operator": CONTAINS, "Removable": True, "Values": {"String": text(code), "Unit": 4}}
            ],
            "WFContentPredicateBoundedDate": False,
        },
        "WFSerializationType": "WFContentPredicateTableTemplate",
    },
    WFContentItemLimitEnabled=True,
    WFContentItemLimitNumber=5,
)

actions = [
    action("detect.dictionary", UUID=DICT, WFInput=attachment({"Type": "ExtensionInput"})),
    get_value(CODE, "Code", "code"),
    action("gettext", UUID=ACTION, CustomOutputName="Action", WFTextActionText=text(field("action"))),
    begin_if(IF_CODE, code, HAS_VALUE),
    find_event,
    action("repeat.each", GroupingIdentifier=EACH, WFControlFlowMode=0, WFInput=attachment(output(FOUND, "Calendar Events"))),
    action("gettext", UUID=NOTES, CustomOutputName="Event Notes", WFTextActionText=text(EVENT_NOTES)),
    begin_if(IF_MATCH, output(NOTES, "Event Notes"), CONTAINS, text(code)),
    action("removeevents", WFInputEvents=attachment(EVENT), WFCalendarIncludeFutureEvents=False),
    end_if(IF_MATCH),
    action("repeat.each", GroupingIdentifier=EACH, WFControlFlowMode=2),
    end_if(IF_CODE),
    begin_if(IF_SET, output(ACTION, "Action"), IS, plain("set")),
    action(
        "addnewevent",
        WFCalendarDescriptor=CALENDAR,
        WFCalendarItemTitle=text(field("title")),
        ShowWhenRun=False,  # adds the event at once, without first showing it
        WFCalendarItemDates=True,
        WFCalendarItemAllDay=False,
        # The app's own text, not a date: a date put in a text field loses its time, and the event lands at noon.
        WFCalendarItemStartDate=text(field("start")),
        WFCalendarItemEndDate=text(field("end")),
        WFCalendarItemLocation=text(field("location")),
        WFCalendarItemNotes=text(field("notes")),
        WFAlertTime="Custom",
        WFAlertCustomTime=text(field("alert")),
    ),
    action("alert", WFAlertActionTitle="Added to your calendar", WFAlertActionMessage=text(field("title")), WFAlertActionCancelButtonShown=False),
    end_if(IF_SET),
    get_value(EMAIL, "Email", "email"),
    begin_if(IF_EMAIL, output(EMAIL, "Email"), HAS_VALUE),
    action("url", UUID=URL, WFURLActionURL=text(output(EMAIL, "Email"))),
    action("openurl", WFInput=attachment(output(URL, "URL"))),
    end_if(IF_EMAIL),
]

add_event = next(i for i, a in enumerate(actions) if a["WFWorkflowActionIdentifier"].endswith(".addnewevent"))

workflow = {
    "WFWorkflowActions": actions,
    "WFWorkflowClientVersion": "2607.1.3",
    "WFWorkflowMinimumClientVersion": 900,
    "WFWorkflowMinimumClientVersionString": "900",
    "WFWorkflowHasShortcutInputVariables": True,
    "WFWorkflowIcon": {"WFWorkflowIconStartColor": 463140863, "WFWorkflowIconGlyphNumber": 59681},
    "WFWorkflowImportQuestions": [
        {"Category": "Parameter", "ActionIndex": add_event, "ParameterKey": "WFCalendarDescriptor",
         "Text": "Which calendar should doctor visits go in?", "DefaultValue": CALENDAR},
    ],
    "WFWorkflowInputContentItemClasses": ["WFStringContentItem"],
    "WFWorkflowTypes": [],
}

with open(sys.argv[1], "wb") as f:
    plistlib.dump(workflow, f, fmt=plistlib.FMT_BINARY)
